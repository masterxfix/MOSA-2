<?php
declare(strict_types=1);
namespace Mosa2\DayVolume;

use DateTimeImmutable;
use DateTimeZone;
use PDO;

function pieces(array $doc,string $isin,DateTimeImmutable $day,?DateTimeImmutable $observedAt=null):?array {
    $data=$doc['evidence']??[];
    if(($doc['request']??null)!=='boerse_frankfurt_trade'||($doc['isin']??null)!==$isin
        ||($data['isin']??null)!==$isin||($data['mic']??null)!=='XFRA'||($data['tradedInPercent']??false)!==false)return null;
    $qty=$data['turnoverInPieces']??null;
    $stamp=$data['timestampLastPrice']??'';
    if(is_float($qty)&&is_finite($qty)&&floor($qty)===$qty&&$qty>=0&&$qty<=9007199254740991)$qty=(int)$qty;
    if(is_string($qty)&&preg_match('/^\d{1,16}(?:\.0{1,8})?$/D',$qty))$qty=(int)$qty;
    if(!is_int($qty)||$qty<0||$qty>9007199254740991||!is_string($stamp)
        ||!preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/D',$stamp))return null;
    try{$local=(new DateTimeImmutable($stamp))->setTimezone($day->getTimezone());}
    catch(\Exception){return null;}
    if(DateTimeImmutable::getLastErrors()!==false||$local->format('Y-m-d')!==$day->format('Y-m-d')
        ||($observedAt!==null&&$local>$observedAt))return null;
    return ['mic'=>'XFRA','pieces'=>$qty,'unit'=>'pieces','kind'=>'cumulative_session_snapshot',
        'session_date'=>$local->format('Y-m-d'),'source'=>'boerse_frankfurt_api','market_at'=>$stamp,
        'observed_at'=>$observedAt?->format('Y-m-d\TH:i:s.uP')];
}

function snapshot(PDO $db,string $folder,DateTimeImmutable $now,string $assetId):array {
    $today=$now->setTimezone(new DateTimeZone('Europe/Berlin'))->setTime(0,0);
    $utc=new DateTimeZone('UTC');
    // Read up to eight distinct recent snapshots per ISIN, allowing a bad latest payload.
    $q=$db->prepare("WITH snapshots AS (
        SELECT f.asset_id,f.source_id,f.file_id,MAX(f.observed_at) AS observed_at,MAX(f.id) AS last_id
        FROM m2_provider_fetches f JOIN m2_sources s ON s.id=f.source_id
        WHERE f.asset_id=? AND s.source_key='provider:boerse_frankfurt_api' AND f.observed_at BETWEEN ? AND ?
          AND f.parser_key='market_response_boerse_frankfurt_trade' AND f.http_status BETWEEN 200 AND 299
        GROUP BY f.asset_id,f.source_id,f.file_id
    ), ranked AS (
        SELECT i.normalized_value AS isin,d.storage_key,LOWER(HEX(d.sha256)) AS sha,a.observed_at,
          ROW_NUMBER() OVER (PARTITION BY a.asset_id ORDER BY a.observed_at DESC,a.last_id DESC) AS position_in_asset
        FROM snapshots a
        JOIN m2_files d ON d.id=a.file_id AND d.entity_id=a.asset_id AND d.source_id=a.source_id
        JOIN m2_asset_identifiers i ON i.asset_id=a.asset_id AND i.identifier_type='isin'
          AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
        WHERE d.storage_backend='dogado_private_market_ndjson_gzip_v1' AND d.byte_size BETWEEN 1 AND 65536
    ) SELECT isin,storage_key,sha,observed_at FROM ranked WHERE position_in_asset<=8 ORDER BY isin,position_in_asset");
    $q->execute([$assetId,$today->setTimezone($utc)->format('Y-m-d H:i:s'),$now->setTimezone($utc)->format('Y-m-d H:i:s.u')]);
    $result=[];
    foreach($q as $file){
        if(isset($result[$file['isin']]))continue;
        $sha=$file['sha'];
        $key=substr($sha,0,2).'/'.$sha.'.ndjson.gz';
        if($key!==$file['storage_key'])throw new \RuntimeException('volume_archive_path');
        $wire=@file_get_contents($folder.'/'.$key,false,null,0,65537);
        if($wire===false||hash('sha256',$wire)!==$sha)throw new \RuntimeException('volume_archive_read');
        $json=@gzdecode($wire,262144);
        if($json===false)throw new \RuntimeException('volume_archive_decode');
        $doc=json_decode($json,true);
        $observedAt=new DateTimeImmutable($file['observed_at'],$utc);
        $volume=is_array($doc)?pieces($doc,$file['isin'],$today,$observedAt):null;
        if($volume!==null)$result[$file['isin']]=$volume;
    }
    return $result;
}

const EXECUTION_FORMATS = [
    'euronext_delayed' => [
        'pattern' => '^mifir_(OSL|AMS|BRU|PAR|MIL)-(EQUITIES|ETFS_FUNDS)-',
        'venues' => ['OSL'=>['XOSL'], 'AMS'=>['XAMS'], 'BRU'=>['XBRU'], 'PAR'=>['XPAR'], 'MIL'=>['XMIL']],
        'mic'=>'Venue', 'isin'=>'MifidInstrumentID', 'id'=>'TradeUniqueIdentifier',
        'quantity'=>'MifidQuantity', 'time'=>'TradingDateTime', 'flag'=>'MmtModificationIndicator',
        'notation'=>'MifidQuantityNotation', 'trim_flag'=>false,
    ],
    'deutsche_boerse_delayed' => [
        'pattern' => '^mifir_(DGAT|DETR)-posttrade-',
        'venues' => ['DGAT'=>['XGAT','TGAT'], 'DETR'=>['XETR','XETA']],
        'mic'=>'venueOfExecution', 'isin'=>'instrumentIdentificationCode', 'id'=>'transactionIdentificationCode',
        'quantity'=>'quantity', 'time'=>'tradingDateAndTime', 'flag'=>'flags',
        'notation'=>'quantityNotation', 'trim_flag'=>true,
    ],
];

function execution(array $row,string $isin,string $source,string $parser,DateTimeImmutable $observed):?array {
    $format = EXECUTION_FORMATS[$source] ?? null;
    if (!$format || !preg_match('/'.$format['pattern'].'/D', $parser, $match)) return null;
    $mic = $row[$format['mic']] ?? null;
    if (($row[$format['isin']] ?? null) !== $isin || !in_array($mic, $format['venues'][$match[1]], true)) return null;
    $id = $row[$format['id']] ?? null;
    $quantity = $row[$format['quantity']] ?? null;
    $time = $row[$format['time']] ?? null;
    $flag = $row[$format['flag']] ?? null;
    if ($format['trim_flag']) $flag = trim((string)$flag);
    $notation = $row[$format['notation']] ?? 'UNIT';
    if(!is_string($id)||$id===''||strlen($id)>128||!is_string($time)
        ||!preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/D',$time))return null;
    $instant=new DateTimeImmutable($time);
    if(DateTimeImmutable::getLastErrors()!==false||$instant>$observed)return null;
    $cancel=preg_match('/\b(?:CANC|AMND)\b/i',(string)$flag)===1;
    if(!$cancel&&(!in_array($flag,['','-','ALGO'],true)||$notation!=='UNIT'
        ||!is_scalar($quantity)||!preg_match('/^\d{1,15}(?:\.0+)?$/D',(string)$quantity)||(int)$quantity<=0))return null;
    $marketAt=$instant->format('Y-m-d\TH:i:s.uP');
    $day=$instant->setTimezone(new DateTimeZone('Europe/Berlin'))->format('Y-m-d');
    return ['mic'=>$mic,'id'=>$id,'pieces'=>$cancel?null:(int)$quantity,'market_at'=>$marketAt,'session_date'=>$day];
}

function includeExecution(array &$trades,array $item):void {
    $id=$item['id'];
    if(!array_key_exists($id,$trades))$trades[$id]=$item;
    elseif($trades[$id]!==$item)$trades[$id]=null;
}

/** One comparable observation per ISIN and session, with the contributing venues retained. */
function totals(array $byIsin,string $day):array {
    $result=[];
    foreach($byIsin as $isin=>$venues){
        $sum=0;$parts=[];$partial=false;
        foreach($venues as $mic=>$volume){
            $pieces=$volume['pieces']??null;
            if(($volume['mic']??null)!==$mic||($volume['unit']??null)!=='pieces'
                ||($volume['session_date']??null)!==$day||!is_int($pieces)||$pieces<0)continue;
            $sum+=$pieces;
            $parts[$mic]=$volume['kind'];
            $partial=$partial||($volume['coverage']??null)==='partial';
        }
        if($parts===[]||$sum>9007199254740991)continue;
        ksort($parts);
        $result[$isin]=['pieces'=>$sum,'unit'=>'pieces','session_date'=>$day,
            'scope'=>'observed_venues','partial'=>$partial,'venue_basis'=>$parts];
    }
    return $result;
}

function reported(PDO $db,string $folder,DateTimeImmutable $now,string $assetId):array {
    $utc=new DateTimeZone('UTC');
    $today=$now->setTimezone(new DateTimeZone('Europe/Berlin'))->setTime(0,0);
    $conditions = [];
    $parameters = [$assetId];
    foreach (EXECUTION_FORMATS as $source => $format) {
        $conditions[] = '(s.source_key = ? AND f.parser_key REGEXP ?)';
        $parameters[] = 'provider:'.$source;
        $parameters[] = $format['pattern'];
    }
    $sourceFilter = implode(' OR ', $conditions);
    $q=$db->prepare("SELECT i.normalized_value AS isin,SUBSTRING(s.source_key,10) AS provider,
        f.parser_key,f.observed_at,d.storage_key,LOWER(HEX(d.sha256)) AS sha
        FROM m2_provider_fetches f JOIN m2_sources s ON s.id=f.source_id
        JOIN m2_files d ON d.id=f.file_id AND d.entity_id=f.asset_id AND d.source_id=f.source_id
        JOIN m2_asset_identifiers i ON i.asset_id=f.asset_id AND i.identifier_type='isin'
          AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
        WHERE f.asset_id=? AND ($sourceFilter)
          AND f.observed_at BETWEEN ? AND ? AND f.http_status=200
          AND d.storage_backend='dogado_private_market_ndjson_gzip_v1' AND d.byte_size BETWEEN 1 AND 65536
        ORDER BY f.observed_at DESC,f.id DESC");
    $q->execute([...$parameters,$today->setTimezone($utc)->format('Y-m-d H:i:s'),$now->setTimezone($utc)->format('Y-m-d H:i:s.u')]);
    $groups=[];
    foreach($q as $file){
        $sha=$file['sha'];
        $key=substr($sha,0,2).'/'.$sha.'.ndjson.gz';
        if($key!==$file['storage_key'])throw new \RuntimeException('volume_archive_path');
        $wire=@file_get_contents($folder.'/'.$key,false,null,0,65537);
        if($wire===false||hash('sha256',$wire)!==$sha)throw new \RuntimeException('volume_archive_read');
        $body=@gzdecode($wire,262144);
        if($body===false)throw new \RuntimeException('volume_archive_decode');
        $observed=new DateTimeImmutable($file['observed_at'],$utc);
        foreach(explode("\n",$body) as $line){
            $row=json_decode($line,true,32);
            if(!is_array($row))continue;
            $item=execution($row,$file['isin'],$file['provider'],$file['parser_key'],$observed);
            if($item===null||$item['session_date']!==$today->format('Y-m-d'))continue;
            $group=&$groups[$file['isin']][$item['mic']];
            if($group===null)$group=['source'=>$file['provider'],'observed_at'=>$observed->format('Y-m-d\TH:i:s.uP'),'trades'=>[]];
            includeExecution($group['trades'],$item);
            unset($group);
        }
    }
    $result=[];
    foreach($groups as $isin=>$venues)foreach($venues as $mic=>$group){
        $quantity=0;$marketAt=null;$count=0;
        foreach($group['trades'] as $trade){
            if(($trade['pieces']??null)===null)continue;
            $quantity+=$trade['pieces'];$marketAt=max($marketAt,$trade['market_at']);$count++;
        }
        if($count===0||$quantity>9007199254740991)continue;
        $result[$isin][$mic]=['mic'=>$mic,'pieces'=>$quantity,'unit'=>'pieces','kind'=>'archived_trades_sum',
            'coverage'=>'partial','session_date'=>$today->format('Y-m-d'),'source'=>$group['source'],
            'market_at'=>$marketAt,'observed_at'=>$group['observed_at'],'trade_count'=>$count];
    }
    return $result;
}

/** Fifteen-minute Berlin clock intervals from the archived reports used by this venue. */
function intervals(PDO $db,string $folder,string $asset,string $isin,array $row,bool $includeOpeningSnapshot=false):?array {
    if ($row['pieces'] == 0) return [];
    $snapshot=$row['basis']==='session_snapshot';
    $source=$row['provider'];
    if ($snapshot && $source!=='boerse_frankfurt_api') return null;
    if (!$snapshot && !isset(EXECUTION_FORMATS[$source])) return null;
    $zone=new DateTimeZone('Europe/Berlin');
    $utc=new DateTimeZone('UTC');
    $start=new DateTimeImmutable($row['session_date'],$zone);
    $filter=$snapshot ? 'f.parser_key=?' : 'f.parser_key REGEXP ?';
    $parser=$snapshot ? 'market_response_boerse_frankfurt_trade' : EXECUTION_FORMATS[$source]['pattern'];
    $q=$db->prepare("SELECT f.parser_key,d.storage_key,LOWER(HEX(d.sha256)) AS sha,MAX(f.observed_at) AS seen
        FROM m2_provider_fetches f JOIN m2_files d ON d.id=f.file_id AND d.entity_id=f.asset_id AND d.source_id=f.source_id
        WHERE f.asset_id=? AND f.source_id=? AND $filter AND f.http_status=200
        AND f.observed_at BETWEEN ? AND ? AND d.storage_backend='dogado_private_market_ndjson_gzip_v1'
        AND d.byte_size BETWEEN 1 AND 65536 GROUP BY f.parser_key,d.storage_key,d.sha256 LIMIT 513");
    $q->execute([$asset,$row['source_id'],$parser,$start->setTimezone($utc)->format('Y-m-d H:i:s'),$row['observed_at']]);
    $files=$q->fetchAll(PDO::FETCH_ASSOC);
    if (count($files)>512) return null;
    $samples=[];$trades=[];
    foreach ($files as $file) {
        $key=substr($file['sha'],0,2).'/'.$file['sha'].'.ndjson.gz';
        if ($key!==$file['storage_key']) return null;
        $wire=@file_get_contents($folder.'/'.$key,false,null,0,65537);
        if ($wire===false || hash('sha256',$wire)!==$file['sha']) return null;
        $body=@gzdecode($wire,262144);
        if ($body===false) return null;
        $seen=new DateTimeImmutable($file['seen'],$utc);
        foreach (explode("\n",$body) as $line) {
            $doc=json_decode($line,true);
            if (!is_array($doc)) continue;
            $item=$snapshot ? pieces($doc,$isin,$start,$seen) : execution($doc,$isin,$source,$file['parser_key'],$seen);
            if (!$item || $item['mic']!==$row['venue'] || $item['session_date']!==$row['session_date']) continue;
            if (!$snapshot) {includeExecution($trades,$item);continue;}
            $stamp=(new DateTimeImmutable($item['market_at']))->setTimezone($utc)->format('Y-m-d H:i:s.u');
            if (isset($samples[$stamp]) && $samples[$stamp]!==$item['pieces']) return null;
            $samples[$stamp]=$item['pieces'];
        }
    }
    return intervalQuantities($snapshot,$samples,$trades,(int)$row['pieces'],$includeOpeningSnapshot);
}

function intervalQuantities(bool $snapshot,array $samples,array $trades,int $total,bool $includeOpeningSnapshot=false):?array {
    $zone=new DateTimeZone('Europe/Berlin');
    $utc=new DateTimeZone('UTC');
    $bins=[];
    $add=static function(string $stamp,int $qty) use (&$bins,$zone,$utc):void {
        $t=(new DateTimeImmutable($stamp,$utc))->setTimezone($zone);
        $slot=4*(int)$t->format('G')+intdiv((int)$t->format('i'),15);
        $bins[$slot]=($bins[$slot]??0)+$qty;
    };
    if ($snapshot) {
        ksort($samples);
        if (!$samples || end($samples)!==$total) return null;
        $previous=null;
        foreach ($samples as $stamp=>$qty) {
            if ($previous!==null && $qty<$previous) return null;
            if ($previous===null && $includeOpeningSnapshot) $add($stamp,$qty);
            if ($previous!==null && $qty>$previous) $add($stamp,$qty-$previous);
            $previous=$qty;
        }
    } else {
        foreach ($trades as $trade) if (isset($trade['pieces'])) $add($trade['market_at'],$trade['pieces']);
        if (array_sum($bins)!==$total) return null;
    }
    return $bins;
}

function volumeRating(int $current,array $history):?array {
    if (!$history || array_sum($history)<=0) return null;
    $mean=array_sum($history)/count($history);
    $ratio=$current/$mean;
    return ['level'=>$ratio<0.8?'low':($ratio>1.2?'high':'normal'),'days'=>count($history),
        'current'=>$current,'mean'=>round($mean),'percent'=>(int)round($ratio*100)];
}

function rating(PDO $db,string $folder,DateTimeImmutable $now,string $isin):?array {
    $berlin=new DateTimeZone('Europe/Berlin');
    $local=$now->setTimezone($berlin);
    $today=$local->format('Y-m-d');
    $sql="SELECT v.*,SUBSTRING(s.source_key,10) AS provider FROM m2_asset_identifiers i
        JOIN m2_market_session_volumes v ON v.asset_id=i.asset_id JOIN m2_sources s ON s.id=v.source_id
        WHERE i.identifier_type='isin' AND i.normalized_value=? AND i.is_primary=1 AND i.scope_key=''
          AND i.valid_to IS NULL AND v.session_date BETWEEN ? AND ? ORDER BY v.session_date DESC";
    $q=$db->prepare($sql);
    $q->execute([$isin,$local->modify('-30 days')->format('Y-m-d'),$today]);
    $sessions=[];
    foreach ($q as $row) {
        if (!isset(EXECUTION_FORMATS[$row['provider']]) && $row['provider']!=='boerse_frankfurt_api') continue;
        $sessions[$row['session_date']][$row['venue']]=$row;
    }
    $venues=$sessions[$today]??[];
    if (!$venues) return null;
    $utc=new DateTimeZone('UTC');
    $cutoff=$local;
    foreach ($venues as $row) {
        $seen=(new DateTimeImmutable($row['observed_at'],$utc))->setTimezone($berlin);
        if ($seen<$cutoff) $cutoff=$seen;
    }
    if ($cutoff->format('Y-m-d')!==$today) return null;
    $slot=(int)$cutoff->format('G')*4+intdiv((int)$cutoff->format('i'),15);
    $totals=[];
    foreach ($sessions as $date=>$rows) {
        if (count($totals)>=11) break;
        $sum=0;
        foreach ($venues as $venue=>$basis) {
            $r=$rows[$venue]??null;
            if (!$r || $r['source_id']!=$basis['source_id'] || $r['basis']!==$basis['basis']) continue 2;
            $end=(new DateTimeImmutable($r['observed_at'],$utc))->setTimezone($berlin);
            if ($end->format('Y-m-d')===$date && (int)$end->format('G')*4+intdiv((int)$end->format('i'),15)<$slot) continue 2;
            $key='m2-volume-profile-v1:'.$isin.':'.$venue.':'.$date.':'.$r['observed_at'].':'.$r['pieces'];
            $cached=false;
            $bins=function_exists('apcu_fetch')?apcu_fetch($key,$cached):null;
            if (!$cached) {
                $bins=intervals($db,$folder,(string)$r['asset_id'],$isin,$r,true);
                if (function_exists('apcu_store') && $bins!==null) apcu_store($key,$bins,$date===$today?900:86400);
            }
            if ($bins===null) continue 2;
            $early=array_filter($bins,static fn($k)=>$k<$slot,ARRAY_FILTER_USE_KEY);
            if (!$early && (int)$r['pieces']>0) continue 2;
            $sum+=array_sum($early);
        }
        $totals[$date]=$sum;
    }
    if (!isset($totals[$today])) return null;
    $current=$totals[$today];unset($totals[$today]);
    $rating=volumeRating($current,$totals);
    if ($rating!==null) {
        $rating['until']=sprintf('%02d:%02d',intdiv($slot,4),($slot%4)*15);
        $rating['venues']=array_keys($venues);
    }
    return $rating;
}

function detail(PDO $db,string $folder,DateTimeImmutable $now,string $isin):?array {
    $q=$db->prepare("SELECT i.asset_id FROM m2_asset_identifiers i
        JOIN m2_assets a ON a.entity_id=i.asset_id AND a.status='active'
        JOIN m2_entities e ON e.id=i.asset_id AND e.entity_type='asset' AND e.status='active'
        WHERE i.normalized_value=? AND i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key=''
          AND (i.valid_from IS NULL OR i.valid_from<=UTC_TIMESTAMP(6)) AND i.valid_to IS NULL LIMIT 2");
    $q->execute([$isin]);
    $ids=$q->fetchAll(PDO::FETCH_COLUMN);
    if(count($ids)!==1)return null;
    $assetId=(string)$ids[0];
    $day=$now->setTimezone(new DateTimeZone('Europe/Berlin'))->format('Y-m-d');
    $query=$db->prepare('SELECT venue,pieces,basis,coverage,session_date,v.observed_at,v.source_id,SUBSTRING(s.source_key,10) AS provider FROM m2_market_session_volumes v JOIN m2_sources s ON s.id=v.source_id
        WHERE asset_id=? AND (session_date=? OR session_date=(
            SELECT MAX(session_date) FROM m2_market_session_volumes WHERE asset_id=? AND session_date<?))
        ORDER BY session_date DESC,venue');
    $query->execute([$assetId,$day,$assetId,$day]);
    $sessions=[]; $profiles=[];
    foreach ($query as $row) {
        $date=$row['session_date'];
        $mic=$row['venue'];
        $profiles[$date][$mic]=intervals($db,$folder,$assetId,$isin,$row);
        $sessions[$date][$mic]=['mic'=>$mic,'pieces'=>(int)$row['pieces'],'unit'=>'pieces','session_date'=>$date,
            'kind'=>$row['basis']==='session_snapshot'?'cumulative_session_snapshot':'archived_trades_sum',
            'coverage'=>$row['coverage']];
    }
    $history=[];
    foreach ($sessions as $date=>$venues) {
        $total=totals([$isin=>$venues],$date)[$isin]??null;
        if ($total===null) continue;
        $total['venues']=array_column($venues,'pieces','mic');
        $total['intervals']=$profiles[$date];
        $total['closed']=$date<$day || !$total['partial'];
        $history[$date]=$total;
    }
    return ['status'=>'ok','isin'=>$isin,'daily_volume'=>$history[$day]??null,'sessions'=>array_values($history)];
}

function persistSession(PDO $db,string $folder,DateTimeImmutable $now,string $assetId,string $isin):void {
    $day=$now->setTimezone(new DateTimeZone('Europe/Berlin'))->format('Y-m-d');
    $utc=new DateTimeZone('UTC');
    $db->beginTransaction();
    try {
        $venues=reported($db,$folder,$now,$assetId)[$isin]??[];
        $snapshot=snapshot($db,$folder,$now,$assetId)[$isin]??null;
        if ($snapshot!==null) $venues[$snapshot['mic']]=$snapshot;
        $delete=$db->prepare('DELETE FROM m2_market_session_volumes WHERE asset_id=? AND session_date=? AND source_id IN (SELECT id FROM m2_sources WHERE source_key IN (\'provider:euronext_delayed\',\'provider:deutsche_boerse_delayed\',\'provider:boerse_frankfurt_api\'))');
        $delete->execute([$assetId,$day]);
        $insert=$db->prepare("INSERT INTO m2_market_session_volumes
            (asset_id,venue,session_date,source_id,pieces,basis,coverage,market_at,observed_at)
            VALUES (?,?,?,(SELECT id FROM m2_sources WHERE source_key=?),?,?,?,?,?)");
        foreach ($venues as $mic=>$volume) {
            $market=(new DateTimeImmutable($volume['market_at']))->setTimezone($utc);
            $observed=(new DateTimeImmutable($volume['observed_at']))->setTimezone($utc);
            $insert->execute([$assetId,$mic,$day,'provider:'.$volume['source'],$volume['pieces'],
                $volume['kind']==='cumulative_session_snapshot'?'session_snapshot':'executions',
                'partial',$market->format('Y-m-d H:i:s.u'),$observed->format('Y-m-d H:i:s.u')]);
        }
        $db->commit();
    } finally {
        if ($db->inTransaction()) $db->rollBack();
    }
}
