<?php
declare(strict_types=1);
namespace Mosa2\HongKongVolume;

use PDO;
use DateTimeImmutable;
use DateTimeZone;
use function Mosa2\Phase2\check;
use function Mosa2\MosaMarket\deferSource;

// Eligibility only. A matching provider bar is still required.
function dueDate(DateTimeImmutable $clock):string {
    $now=$clock->setTimezone(new DateTimeZone('Asia/Hong_Kong'));
    $session=(int)$now->format('H')<18?$now->modify('-1 day'):$now;
    while ((int)$session->format('N')>5) $session=$session->modify('-1 day');
    return $session->format('Y-m-d');
}

/** One due HKD listing per tick, with the same registered assets, source IDs and lock as quotes. */
function dailyVolumes(PDO $db,string $periodic,string $python,array $registered,string $source,string $mappingSource):array {
    $now=new \DateTimeImmutable('now',new \DateTimeZone('Asia/Hong_Kong'));
    $dayDue=dueDate($now);
    $marks=implode(',',array_fill(0,count($registered),'?'));
    $due=$db->prepare("SELECT i.normalized_value FROM m2_asset_identifiers i
        JOIN m2_sync_checkpoints m ON m.source_id=? AND m.stream_key=CONCAT('mapping:',i.normalized_value)
        LEFT JOIN m2_sync_checkpoints c ON c.source_id=? AND c.stream_key=CONCAT('volume:',i.normalized_value)
        WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
          AND i.normalized_value IN ($marks) AND m.cursor_value='mapped' AND m.updated_at>=UTC_TIMESTAMP()-INTERVAL 8 DAY
          AND (c.id IS NULL OR (c.watermark_at<=UTC_TIMESTAMP() AND (c.cursor_value<>?
               OR EXISTS (SELECT 1 FROM m2_market_session_volumes v
                   WHERE v.asset_id=i.asset_id AND v.venue='XHKG' AND v.source_id=c.source_id
                     AND v.session_date=? AND v.basis='session_snapshot' AND v.coverage='partial')))
               OR (c.cursor_value='no_listing' AND m.updated_at>c.updated_at))
          AND NOT EXISTS (SELECT 1 FROM m2_sync_checkpoints throttle WHERE throttle.source_id=?
              AND throttle.stream_key='scheduled_market_cooldown' AND throttle.watermark_at>UTC_TIMESTAMP())
        ORDER BY c.updated_at,i.normalized_value LIMIT 12");
    $due->execute([$mappingSource,$source,...array_keys($registered),'seen:'.$dayDue,$dayDue,$source]);
    $isins=$due->fetchAll(PDO::FETCH_COLUMN);
    if (!$isins) return ['status'=>'up_to_date'];
    $listings=\Mosa2\ListingHints\lookup($db,$periodic.'/state/market-evidence',$isins,
        '\Mosa2\MarketFiles\hongKongSymbols');
    $checkpoint=$db->prepare("INSERT INTO m2_sync_checkpoints (source_id,stream_key,cursor_value,watermark_at,updated_at)
        VALUES (?,?,?,TIMESTAMPADD(MINUTE,?,UTC_TIMESTAMP()),UTC_TIMESTAMP(6))
        ON DUPLICATE KEY UPDATE cursor_value=?,watermark_at=TIMESTAMPADD(MINUTE,?,UTC_TIMESTAMP()),updated_at=UTC_TIMESTAMP(6)");
    $mark=static function(string $isin,string $status,int $minutes) use($checkpoint,$source):void {
        $checkpoint->execute([$source,'volume:'.$isin,$status,$minutes,$status,$minutes]);
    };
    $symbol=null;
    foreach ($isins as $isin) {
        $symbol=$listings[$isin][0]??null;
        if ($symbol!==null) break;
        $mark($isin,'no_listing',1440);
    }
    if ($symbol===null) return ['status'=>'no_due_listing'];
    $mark($isin,'pending',30);
    $secret=$periodic.'/state/datacedar.key';
    check(realpath($secret)===$secret && (fileperms($secret)&0777)===0600,'volume_credential');
    $process=proc_open([$python,dirname(__DIR__).'/datacedar_hkex_volume_probe.py',$symbol],
        [['file','/dev/null','r'],['pipe','w'],['file','/dev/null','a']],$pipes,null,
        ['DATACEDAR_API_KEY'=>trim(file_get_contents($secret))]);
    check(is_resource($process),'volume_process');
    $data=stream_get_contents($pipes[1]);fclose($pipes[1]);
    $exit=proc_close($process);
    if ($exit!==0) {
        $failure=json_decode($data,true);$http=$failure['http']??null;
        if (in_array($http,[401,403,429],true)) deferSource($db,$source,$http,$failure['retry_after']??null);
        if ($http===404) $mark($isin,'unavailable',1440);
        return ['status'=>'volume_import_failed','symbol'=>$symbol,'http'=>$http];
    }
    $result=json_decode($data,true,32,JSON_THROW_ON_ERROR);
    check($result['mic']==='XHKG' && $result['unit']==='pieces','volume_units');
    $db->beginTransaction();
    try {
        $save=$db->prepare("INSERT INTO m2_market_session_volumes
            (asset_id,venue,session_date,source_id,pieces,basis,coverage,market_at,observed_at)
            VALUES (?,'XHKG',?,?,?,'session_snapshot','complete',?,UTC_TIMESTAMP(6))
            ON DUPLICATE KEY UPDATE pieces=VALUES(pieces),source_id=VALUES(source_id),coverage=VALUES(coverage),observed_at=UTC_TIMESTAMP(6)");
        $rows=$result['rows'][$symbol]??[];
        check(count($rows)>0,'volume_rows');
        $latest=null;
        foreach($rows as $day=>$pieces){
            check(preg_match('/^\d{4}-\d{2}-\d{2}$/D',$day)===1 && $day<=$now->format('Y-m-d') && is_int($pieces) && $pieces>=0,'volume_bar');
            if ($day>$dayDue) continue;
            $save->execute([$registered[$isin]['id'],$day,$source,$pieces,$day.' 00:00:00']);
            if ($latest===null || $day>$latest) $latest=$day;
        }
        check($latest!==null,'volume_no_closed_session');
        $mark($isin,'seen:'.$latest,$latest===$dayDue?0:30);
        $db->commit();
        return ['status'=>'stored','symbol'=>$symbol,'session'=>$latest];
    }finally{if($db->inTransaction())$db->rollBack();}
}

/** Current reference only. Keep the two series independent of EUR Current and volume ratings. */
function quoteMode(DateTimeImmutable $clock,array $state):?string {
    $hk=$clock->setTimezone(new DateTimeZone('Asia/Hong_Kong'));
    $day=$hk->format('Y-m-d');
    $weekday=(int)$hk->format('N')<=5;
    $minute=(int)$hk->format('H')*60+(int)$hk->format('i');
    $session=$weekday && (($minute>=570 && $minute<=745) || ($minute>=780 && $minute<985));
    $close=$state['daily']['session']??'';
    $now=$clock->getTimestamp();
    if ($session && $close<$day && ($state['minute_due']??0)<=$now) return 'minute';
    $due=dueDate($hk->modify('+95 minutes')); // 16:25 HKT, after closing auction and typical delay.
    if ($close<$due && ($state['daily_due']??0)<=$now) return 'daily';
    return null;
}

function publishQuotes(string $path,array $state):void {
    $tmp=tempnam(dirname($path),'.xhkg-');
    check(is_string($tmp) && dirname($tmp)===dirname($path),'hk_temp');
    try {
        $json=json_encode((object)$state,JSON_THROW_ON_ERROR);
        check(strlen($json)<524288 && chmod($tmp,0600) &&
            file_put_contents($tmp,$json,LOCK_EX)===strlen($json) && rename($tmp,$path),'hk_write');
    } finally { if(is_file($tmp))unlink($tmp); }
}

// Research summaries only. First receipt per Berlin quarter hour and latest point,
// not an intraday feed replica. Keep first receipt stable on repeated provider bars.
function rememberReference(string $folder,string $isin,array $entry,string $mode):void {
    $point=$entry[$mode];
    $day=$point['session'];
    if(!preg_match('/^\d{4}-\d\d-\d\d$/D',$day))return;
    $path=$folder.'/xhkg-day-'.$day.'.json';
    $rows=is_file($path)&&!is_link($path)?json_decode(file_get_contents($path,false,null,0,524288),true,20,JSON_THROW_ON_ERROR):[];
    $row=$rows[$isin]??['symbol'=>$entry['symbol'],'asset'=>$entry['asset']];
    if($row['asset']!==$entry['asset']||$row['symbol']!==$entry['symbol'])return;
    if($mode==='minute'){
        if(isset($entry['daily']) && $entry['daily']['session']<$day)$row['base']=$entry['daily'];
        $slot=intdiv($point['observed'],900);
        $row['samples'][$slot]??=$point;
        $row['minute']=$point;
    }else{
        $row['daily']=$point;
    }
    $rows[$isin]=$row;
    publishQuotes($path,$rows);
}

// Volume by Hong Kong minute. Keep only the open session's minute counts;
// the two most recent profiles contain Berlin quarter hours, never synthetic trades.
function mergeProfile(array &$entry,string $day,array $volumes,bool $closed):void {
    $hk=new DateTimeZone('Asia/Hong_Kong');
    $date=DateTimeImmutable::createFromFormat('!Y-m-d',$day,$hk);
    if(!$date||$date->format('Y-m-d')!==$day||(int)$date->format('N')>5||!$volumes)return;
    $start=$date->setTime(9,30)->setTimezone(new DateTimeZone('Europe/Berlin'));
    $first=(int)$start->format('H')*4+2;
    $minutes=($entry['open_day']??null)===$day?$entry['open_minutes']:[];
    foreach($volumes as $m=>$qty){
        if(!is_int($m)||!(($m>=570&&$m<720)||($m>=780&&$m<960))
            ||!is_int($qty)||$qty<0||$qty>1000000000000)return;
        $minutes[$m]=$qty;
    }
    $bins=[];
    foreach($minutes as $m=>$qty){
        $slot=$first+intdiv($m-570,15);
        $bins[$slot]=($bins[$slot]??0)+$qty;
    }
    ksort($bins);
    $sum=array_sum($bins);
    if($closed&&isset($entry['daily']['pieces'])&&$sum>$entry['daily']['pieces'])return;
    $entry['profiles'][$day]=['bins'=>$bins,'first'=>$first,'count'=>count($minutes),
        'sum'=>$sum,'closed'=>$closed,'last'=>$date->setTime(0,0)->getTimestamp()+max(array_keys($minutes))*60];
    krsort($entry['profiles']);
    $entry['profiles']=array_slice($entry['profiles'],0,2,true);
    if(!$closed){
        $entry['open_day']=$day;
        $entry['open_minutes']=$minutes;
    }elseif(($entry['open_day']??null)===$day){
        unset($entry['open_day'],$entry['open_minutes']);
    }
}

function collectQuotes(PDO $db,string $periodic,string $python,array $registered,string $source):array {
    if (!$registered) return ['status'=>'empty'];
    $folder=$periodic.'/state';
    $path=$folder.'/xhkg-latest.json';
    $now=new DateTimeImmutable('now',new DateTimeZone('Asia/Hong_Kong'));
    $stamp=$now->getTimestamp();
    $blocked=$db->prepare("SELECT 1 FROM m2_sync_checkpoints WHERE source_id=? AND stream_key='scheduled_market_cooldown' AND watermark_at>UTC_TIMESTAMP()");
    $blocked->execute([$source]);
    if ($blocked->fetchColumn()) return ['status'=>'cooldown'];
    $prior=is_file($path) && !is_link($path) ? json_decode(file_get_contents($path,false,null,0,524288),true) : [];
    if (!is_array($prior)) $prior=[];
    $map=\Mosa2\ListingHints\lookup($db,$folder.'/market-evidence',array_keys($registered),'\Mosa2\MarketFiles\hongKongSymbols');
    $all=$queue=[];
    foreach ($map as $isin=>$codes) {
        if (count($codes)!==1 || !preg_match('/^hkex:[1-9][0-9]{0,3}$/D',$codes[0])) continue;
        $old=$prior[$isin]??[];
        $all[$isin]=($old['symbol']??null)===$codes[0] && ($old['asset']??null)===$registered[$isin]['id']
            ?$old:['symbol'=>$codes[0],'asset'=>$registered[$isin]['id']];
        $mode=quoteMode($now,$all[$isin]);
        // Upgrade cached closes once, without displacing a due minute.
        if ($mode===null && isset($all[$isin]['daily']) && empty($all[$isin]['daily']['paired'])
            && ($all[$isin]['pair_due']??0)<=$stamp) $mode='daily';
        $day=$all[$isin]['daily']['session']??'';
        if($mode===null && $day!=='' && $day>=$now->modify('-7 days')->format('Y-m-d')
            && empty($all[$isin]['profiles'][$day]['closed'])
            && ($all[$isin]['profile_due']??0)<=$stamp) $mode='profile';
        if ($mode!==null) $queue[$isin]=$mode;
    }
    if ($all!=$prior) publishQuotes($path,$all);
    if (!$queue) return ['status'=>'up_to_date','mapped'=>count($all)];
    $secret=$folder.'/datacedar.key';
    check(realpath($secret)===$secret && (fileperms($secret)&0777)===0600,'hk_credential');
    // Oldest attempted first, including across skipped cron ticks. Bound the total extra work.
    uksort($queue,static fn($a,$b)=>($all[$a]['attempt']??0)<=>($all[$b]['attempt']??0));
    $started=hrtime(true);
    $report=[];
    foreach (array_slice($queue,0,3,true) as $isin=>$mode) {
        if ($report) {
            if (hrtime(true)-$started>3500000000) break;
            usleep(1100000);
        }
        $entry=$all[$isin];
        $symbol=$entry['symbol'];
        $entry['attempt']=time();
        if($mode==='daily')$entry['pair_due']=$stamp+1800;
        $entry[$mode.'_due']=$stamp+($mode==='minute'?45:900);
        $all[$isin]=$entry;
        publishQuotes($path,$all);
        $command=[$python,dirname(__DIR__).'/datacedar_hkex_volume_probe.py','--latest',$mode,$symbol];
        if($mode==='profile')$command[]=$entry['daily']['session'];
        $process=proc_open($command,
            [['file','/dev/null','r'],['pipe','w'],['file','/dev/null','a']],$pipes,null,
            ['DATACEDAR_API_KEY'=>trim(file_get_contents($secret))]);
        check(is_resource($process),'hk_process');
        $wire=stream_get_contents($pipes[1]);fclose($pipes[1]);
        $exit=proc_close($process);
        $result=json_decode($wire,true);
        $http=$result['http']??null;
        $report[$symbol]=['mode'=>$mode,'http'=>$http,'status'=>'unavailable'];
        if (in_array($http,[401,403,429],true)) {
            deferSource($db,$source,$http,$result['retry_after']??null);
            break;
        }
        if ($exit!==0 || $http!==200 || ($result['symbol']??null)!==$symbol || ($result['kind']??null)!==$mode) continue;
        $point=$result['point']??null;
        if($mode==='profile'){
            $day=$entry['daily']['session'];
            if(($result['session']??null)===$day && ($point['session']??null)===$day)
                mergeProfile($all[$isin],$day,$result['volumes']??[],true);
            $ok=!empty($all[$isin]['profiles'][$day]['closed']);
            $report[$symbol]['status']=$ok?'stored':'waiting';
            if(!$ok)$all[$isin]['profile_due']=$stamp+3600;
            publishQuotes($path,$all);
            continue;
        }
        if (!$point) { $report[$symbol]['status']='waiting';continue; }
        $field=$mode==='daily'?'session':'market_at';
        if (isset($entry[$mode]) && $point[$field]<$entry[$mode][$field]) continue;
        if($mode==='minute')mergeProfile($all[$isin],$point['session'],$result['volumes']??[],false);
        if($mode==='daily'&&($entry['daily']['session']??null)!==$point['session'])unset($all[$isin]['profile_due']);
        $priorPoint=$entry[$mode]??null;
        $same=$priorPoint && $point[$field]===$priorPoint[$field] && $point['price']===$priorPoint['price'];
        if($mode==='daily')$point['paired']=true;
        $all[$isin][$mode]=$point+['observed'=>$same?$priorPoint['observed']:time()];
        if ($mode==='daily' && $point['session']<dueDate($now->modify('+95 minutes')) && (int)$now->format('N')>5)
            $all[$isin]['daily_due']=$stamp+21600;
        publishQuotes($path,$all);
        $report[$symbol]['status']='stored';
        try {rememberReference($folder,$isin,$all[$isin],$mode);}
        catch(\Throwable){$report[$symbol]['status']='summary_failed';}
    }
    return ['status'=>'checked','listings'=>$report];
}
