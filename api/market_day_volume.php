<?php
declare(strict_types=1);
namespace Mosa2\DayVolume;

use DateTimeImmutable;
use DateTimeZone;
use PDO;

// A single MiFIR file can contain many executions or order book entries.
// The stored wire limit and the smaller limit for single snapshots stay in force.
const VOLUME_SNAPSHOT_BYTES = 262144;
const VOLUME_MIFIR_BYTES = 2097152;

function readVolumeArchive(string $folder,array $file): string {
    $sha=$file['sha'];
    $key=substr($sha,0,2).'/'.$sha.'.ndjson.gz';
    if($key!==$file['storage_key'])throw new \RuntimeException('volume_archive_path');
    $wire=@file_get_contents($folder.'/'.$key,false,null,0,65537);
    if($wire===false||strlen($wire)>65536||hash('sha256',$wire)!==$sha)throw new \RuntimeException('volume_archive_read');
    $limit=str_starts_with($file['parser_key']??'','mifir_')?VOLUME_MIFIR_BYTES:VOLUME_SNAPSHOT_BYTES;
    $body=@gzdecode($wire,$limit+1);
    if($body===false||strlen($body)>$limit)throw new \RuntimeException('volume_archive_decode');
    return $body;
}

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
        $doc=json_decode(readVolumeArchive($folder,$file),true);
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
        'venues' => ['DGAT'=>['XGAT','XGRM','TGAT'], 'DETR'=>['XETR','XETA']],
        'mic'=>'venueOfExecution', 'isin'=>'instrumentIdentificationCode', 'id'=>'transactionIdentificationCode',
        'quantity'=>'quantity', 'time'=>'tradingDateAndTime', 'flag'=>'flags',
        'notation'=>'quantityNotation', 'trim_flag'=>true,
    ],
];

const WEB_ARCHIVE_LIMIT=512;
const COLLECTOR_ARCHIVE_LIMIT=2048;

function archiveLimit(bool $collector):int {
    return $collector && PHP_SAPI==='cli' ? COLLECTOR_ARCHIVE_LIMIT : WEB_ARCHIVE_LIMIT;
}

/** Narrow the provider's first capture to the feed for this MIC before ranking files. */
function venueArchivePattern(string $source,string $mic,bool $books=false):string {
    $format=EXECUTION_FORMATS[$source]??null;
    if (!$format) return '^$';
    foreach ($format['venues'] as $feed=>$aliases) {
        if (!in_array($mic,$aliases,true)) continue;
        $group='('.implode('|',array_keys($format['venues'])).')';
        $pattern=str_replace($group,'('.$feed.')',$format['pattern'],$replacements);
        if ($replacements!==1) throw new \LogicException('venue_archive_pattern');
        return $books?str_replace('posttrade','(pretrade|posttrade)',$pattern):$pattern;
    }
    return '^$';
}

function execution(array $row,string $isin,string $source,string $parser,DateTimeImmutable $observed,?array &$times=null):?array {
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
    // Only the timestamp conversion is shared. Each report has its own observation cutoff.
    if (isset($times[$time])) {
        [$instant,$marketAt,$day,$slot]=$times[$time];
    } else {
        $instant=new DateTimeImmutable($time);
        if (DateTimeImmutable::getLastErrors()!==false) return null;
        $marketAt=$instant->format('Y-m-d\TH:i:s.uP');
        $local=$instant->setTimezone(new DateTimeZone('Europe/Berlin'));
        $day=$local->format('Y-m-d');
        if ($times!==null) {
            $slot=quarterSlot($local);
            if (count($times)>=512) $times=[];
            $times[$time]=[$instant,$marketAt,$day,$slot];
        }
    }
    if ($instant>$observed) return null;
    $cancel=preg_match('/\b(?:CANC|AMND)\b/i',(string)$flag)===1;
    if(!$cancel&&(!in_array($flag,['','-','ALGO'],true)||$notation!=='UNIT'
        ||!is_scalar($quantity)||!preg_match('/^\d{1,15}(?:\.0+)?$/D',(string)$quantity)||(int)$quantity<=0))return null;
    $item=['mic'=>$mic,'id'=>$id,'pieces'=>$cancel?null:(int)$quantity,'market_at'=>$marketAt,'session_date'=>$day];
    if ($times!==null) $item['slot']=$slot;
    return $item;
}

function quarterSlot(DateTimeImmutable $local):int {
    return 4*(int)$local->format('G')+intdiv((int)$local->format('i'),15);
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

/** Keep a single private checkpoint per asset. A changed archive prefix forces replay. */
function executionLedger(string $folder,string $asset,string $day,array $files,bool $cache,int &$reads):array {
    $reads=0;
    $path=$folder.'/volume-profiles/executions-'.hash('sha256',$asset).'.json';
    $state=null;
    if ($cache && is_file($path) && !is_link($path) && filesize($path)<=8388608) {
        $state=json_decode((string)@file_get_contents($path),true);
    }
    $n=$state['count']??0;
    if (($state['day']??null)!==$day || !is_int($n) || $n<1 || $n>count($files)) $n=0;
    $hash=hash_init('sha256');
    $groups=[];
    $prefix=null;
    foreach ($files as $index=>$file) {
        hash_update($hash,json_encode($file,JSON_THROW_ON_ERROR)."\n");
        if ($index+1===$n) $prefix=hash_final(hash_copy($hash));
    }
    $digest=hash_final($hash);
    if ($n && ($state['prefix']??null)===$prefix && is_array($state['groups']??null)
        && ($state['checksum']??null)===hash('sha256',json_encode($state['groups'],JSON_THROW_ON_ERROR))) {
        $groups=$state['groups'];
    } else $n=0;
    unset($state);
    $utc=new DateTimeZone('UTC');
    $times=[];
    for ($i=$n;$i<count($files);$i++) {
        $file=$files[$i];
        $body=readVolumeArchive($folder,$file);
        $reads++;
        $observed=new DateTimeImmutable($file['observed_at'],$utc);
        foreach (explode("\n",$body) as $line) {
            $row=json_decode($line,true,32);
            if (!is_array($row)) continue;
            $item=execution($row,$file['isin'],$file['provider'],$file['parser_key'],$observed,$times);
            if ($item===null || $item['session_date']!==$day) continue;
            $group=&$groups[$file['isin']][$item['mic']];
            $group??=['trades'=>[],'bins'=>[]];
            $group['source']=$file['provider'];
            $group['observed_at']=$observed->format('Y-m-d\TH:i:s.uP');
            // A duplicate is inert. A conflicting ID or cancellation retires the original once.
            $id=$item['id'];
            $trade=[$item['pieces'],$item['market_at'],$item['slot']];
            if (!array_key_exists($id,$group['trades'])) {
                $group['trades'][$id]=$trade;
                if ($trade[0]!==null) {
                    $slot=$trade[2];
                    $group['bins'][$slot]=($group['bins'][$slot]??0)+$trade[0];
                }
            } elseif (($prior=$group['trades'][$id])!==null && $prior!==$trade) {
                if ($prior[0]!==null) {
                    $slot=$prior[2];
                    $group['bins'][$slot]-=$prior[0];
                    if (!$group['bins'][$slot]) unset($group['bins'][$slot]);
                }
                $group['trades'][$id]=null;
            }
            unset($group);
        }
    }
    if ($cache && $reads && is_dir(dirname($path))) {
        try {
            $json=json_encode($groups,JSON_THROW_ON_ERROR);
            if (strlen($json)<8300000) publishVolume($path,['day'=>$day,'count'=>count($files),
                'prefix'=>$digest,'groups'=>$groups,'checksum'=>hash('sha256',$json)]);
        } catch (\RuntimeException $e) { /* The next tick can replay the archive. */ }
    }
    return $groups;
}

function reported(PDO $db,string $folder,DateTimeImmutable $now,string $assetId,?array &$profiles=null,?callable $confirm=null):array {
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
        ORDER BY f.observed_at,f.id");
    $q->execute([...$parameters,$today->setTimezone($utc)->format('Y-m-d H:i:s'),$now->setTimezone($utc)->format('Y-m-d H:i:s.u')]);
    $reads=0;
    $groups=executionLedger($folder,$assetId,$today->format('Y-m-d'),$q->fetchAll(PDO::FETCH_ASSOC),$profiles!==null,$reads);
    $result=[];
    foreach($groups as $isin=>$venues)foreach($venues as $mic=>$group){
        $quantity=0;$marketAt=null;$count=0;
        foreach($group['trades'] as $trade){
            if(!isset($trade[0]))continue;
            $quantity+=$trade[0];$marketAt=max($marketAt,$trade[1]);$count++;
        }
        if($count===0||$quantity>9007199254740991)continue;
        if ($profiles!==null && array_sum($group['bins'])===$quantity) $profiles[$isin][$mic]=$group['bins'];
        $result[$isin][$mic]=['mic'=>$mic,'pieces'=>$quantity,'unit'=>'pieces','kind'=>'archived_trades_sum',
            'coverage'=>'partial','session_date'=>$today->format('Y-m-d'),'source'=>$group['source'],
            'market_at'=>$marketAt,'observed_at'=>$group['observed_at'],'trade_count'=>$count];
        if ($confirm && $profiles!==null && isset($profiles[$isin][$mic])) {
            try {
                if ($confirm($folder,$now,$assetId,$isin,$result[$isin][$mic],$group['trades'])===true)
                    $result[$isin][$mic]['coverage']='complete';
            } catch (\Throwable) { /* Never lose a reported amount if reconciliation fails. */ }
        }
    }
    return $result;
}

/** Match only an earlier two-sided book in the same UTC second, venue and currency. */
function bookObservation(array $doc,string $isin,string $venue):?array {
    if (($doc['instrumentIdentificationCode']??null)!==$isin || ($doc['venue']??null)!==$venue
        || ($doc['priceNotation']??null)!=='MONE' || !preg_match('/^[A-Z]{3}$/D',$doc['priceCurrency']??'')) return null;
    $prices=[];$times=[];
    foreach (['BUYI','SELL'] as $side) {
        $best=null;
        foreach ($doc['side'][$side]??[] as $level) {
            if (!is_numeric($level['quantity']??null) || $level['quantity']<=0 || !is_numeric($level['price']??null)
                || $level['price']<=0) continue;
            $time=$level['updateDateAndTime']??'';
            if (!preg_match('/^([0-9T:-]{19})(?:\.([0-9]{1,9}))?Z$/D',$time,$m)) return null;
            $price=(float)$level['price'];
            if ($best===null || ($side==='BUYI'?$price>$best:$price<$best)) {
                $best=$price;
                $times[$side]=$m[1].'.'.str_pad($m[2]??'',9,'0');
            } elseif ($price===$best) return null;
        }
        if ($best===null) return null;
        $prices[$side]=$best;
    }
    $second=substr($times['BUYI'],0,19);
    if ($prices['BUYI']>=$prices['SELL'] || $second!==substr($times['SELL'],0,19)) return null;
    return ['key'=>$doc['priceCurrency'].$second,'stamp'=>max($times),'bid'=>$prices['BUYI'],'ask'=>$prices['SELL']];
}

function pressureLevel(array $flow,int $volume):?array {
    $matched=$flow['buy']+$flow['sell'];
    if ($matched>$volume || $flow['count']<5 || $matched<=0 || $matched<$volume*0.5) return null;
    $share=$flow['buy']/$matched;
    $level=$share>=0.70?'buy_strong':($share>=0.55?'buy':($share<=0.30?'sell_strong':($share<=0.45?'sell':'balanced')));
    return ['level'=>$level,'count'=>$flow['count'],'covered'=>round(100*$matched/$volume,1),
        'buy'=>$flow['buy'],'sell'=>$flow['sell'],'ticks'=>$flow['ticks']??0,'total'=>$volume];
}

// Keep each venue and currency separate. A unique, preceding book takes priority.
// For missing books use a recent price change only. Never order conflicting simultaneous prints.
function tradeFlow(array $trades,array $books,?array &$audit=null):array {
    $groups=$bins=[];
    foreach ($trades as $t) {
        if (!isset($t['pieces'],$t['slot'])) continue;
        $k=$t['slot'];
        $audit[$k]??=['trades'=>0,'noPrice'=>0,'offQuote'=>0,'noTick'=>0];
        $audit[$k]['trades']++;
        if (!isset($t['stamp']) || $t['price']<=0) {
            $audit[$k]['noPrice']+=$t['pieces'];
            continue;
        }
        $groups[substr($t['book_key'],0,3)][$t['stamp']][]=$t;
    }
    foreach ($groups as $series) {
        ksort($series,SORT_STRING);
        $previous=$tick=$changed=null;
        foreach ($series as $stamp=>$prints) {
            $price=$prints[0]['price'];
            $second=strtotime(substr($stamp,0,19).'Z');
            foreach ($prints as $t) if ($t['price']!==$price) { $price=null; break; }
            if ($price===null || $previous===null || $second-$last>300) {
                $tick=$changed=null;
            } elseif ($price!==$previous) {
                $tick=$price>$previous?'buy':'sell';
                $changed=$second;
            }
            $previous=$price;
            $last=$second;
            foreach ($prints as $t) {
                $book=$books[$t['book_key']]??null;
                $quoted=$book && $book['stamp']<$stamp;
                if ($quoted) {
                    if ($t['price']===$book['ask']) $side='buy';
                    elseif ($t['price']===$book['bid']) $side='sell';
                    else { $audit[$t['slot']]['offQuote']+=$t['pieces']; continue; }
                } elseif ($tick && $second-$changed<=300) $side=$tick;
                else { $audit[$t['slot']]['noTick']+=$t['pieces']; continue; }
                $k=$t['slot'];
                $bins[$k]??=EMPTY_FLOW+['ticks'=>0];
                $bins[$k][$side]+=$t['pieces'];
                $bins[$k]['count']++;
                if (!$quoted) $bins[$k]['ticks']+=$t['pieces'];
            }
        }
    }
    return $bins;
}

/** Fifteen-minute Berlin clock intervals from the archived reports used by this venue. */
function intervals(PDO $db,string $folder,string $asset,string $isin,array $row,bool $includeOpeningSnapshot=false,?array &$flow=null,?string $before=null,?array $files=null,?array &$times=null,bool $collector=false):?array {
    if ($row['pieces'] == 0) return [];
    $snapshot=$row['basis']==='session_snapshot';
    $source=$row['provider'];
    if ($snapshot && $source!=='boerse_frankfurt_api') return null;
    if (!$snapshot && !isset(EXECUTION_FORMATS[$source])) return null;
    $zone=new DateTimeZone('Europe/Berlin');
    $utc=new DateTimeZone('UTC');
    $start=new DateTimeImmutable($row['session_date'],$zone);
    $estimate=$flow!==null && $before!==null && isset(EXECUTION_FORMATS[$source]) && !$snapshot;
    $limit=archiveLimit($collector && $files!==null);
    if ($files===null) {
        $sentinel=$limit+1;
        $filter=$snapshot ? 'f.parser_key=?' : 'f.parser_key REGEXP ?';
        $parser=$snapshot ? 'market_response_boerse_frankfurt_trade' : venueArchivePattern($source,$row['venue'],$estimate);
        $q=$db->prepare("SELECT f.parser_key,d.storage_key,LOWER(HEX(d.sha256)) AS sha,MAX(f.observed_at) AS seen
            FROM m2_provider_fetches f JOIN m2_files d ON d.id=f.file_id AND d.entity_id=f.asset_id AND d.source_id=f.source_id
            WHERE f.asset_id=? AND f.source_id=? AND $filter AND f.http_status=200
            AND f.observed_at BETWEEN ? AND ? AND d.storage_backend='dogado_private_market_ndjson_gzip_v1'
            AND d.byte_size BETWEEN 1 AND 65536 GROUP BY f.parser_key,d.storage_key,d.sha256 LIMIT $sentinel");
        $q->execute([$asset,$row['source_id'],$parser,$start->setTimezone($utc)->format('Y-m-d H:i:s'),$row['observed_at']]);
        $files=$q->fetchAll(PDO::FETCH_ASSOC);
    }
    if (count($files)>$limit) return null;
    $samples=[];$trades=[];$books=[];
    foreach ($files as $file) {
        try {
            $body=readVolumeArchive($folder,$file);
        } catch (\RuntimeException) {
            return null;
        }
        $seen=new DateTimeImmutable($file['seen'],$utc);
        foreach (explode("\n",$body) as $line) {
            $doc=json_decode($line,true);
            if (!is_array($doc)) continue;
            if ($estimate && str_contains($file['parser_key'],'-pretrade-')) {
                $book=bookObservation($doc,$isin,$row['venue']);
                if ($book!==null) {
                    $k=$book['key'];
                    if (!array_key_exists($k,$books)) $books[$k]=$book;
                    elseif ($books[$k]!==$book) $books[$k]=null;
                }
                continue;
            }
            $item=$snapshot ? pieces($doc,$isin,$start,$seen) : execution($doc,$isin,$source,$file['parser_key'],$seen,$times);
            if (!$item || $item['mic']!==$row['venue'] || $item['session_date']!==$row['session_date']) continue;
            if ($estimate) {
                $item['slot']??=quarterSlot((new DateTimeImmutable($item['market_at']))->setTimezone($zone));
                $euro=$source==='euronext_delayed';
                $currency=$doc[$euro?'MifidPriceCurrency':'priceCurrency']??'';
                $price=$doc[$euro?'MifidPrice':'price']??null;
                $notation=$doc[$euro?'MifidPriceNotation':'priceNotation']??null;
                if ($notation==='MONE' && is_numeric($price) && preg_match('/^[A-Z]{3}$/D',$currency)
                    && preg_match('/^([0-9T:-]{19})(?:\.([0-9]{1,9}))?Z$/D',$doc[EXECUTION_FORMATS[$source]['time']],$m)) {
                    $item['book_key']=$currency.$m[1];
                    $item['stamp']=$m[1].'.'.str_pad($m[2]??'',9,'0');
                    $item['price']=(float)$price;
                }
            }
            if (!$snapshot) {includeExecution($trades,$item);continue;}
            $stamp=(new DateTimeImmutable($item['market_at']))->setTimezone($utc)->format('Y-m-d H:i:s.u');
            if (isset($samples[$stamp]) && $samples[$stamp]!==$item['pieces']) return null;
            $samples[$stamp]=$item['pieces'];
        }
    }
    if ($estimate) {
        $audit=[];
        $slots=tradeFlow($trades,$books,$audit);
        $flow=compact('slots','audit');
    }
    return intervalQuantities($snapshot,$samples,$trades,(int)$row['pieces'],$includeOpeningSnapshot);
}

function intervalQuantities(bool $snapshot,array $samples,array $trades,int $total,bool $includeOpeningSnapshot=false):?array {
    $zone=new DateTimeZone('Europe/Berlin');
    $utc=new DateTimeZone('UTC');
    $bins=[];
    $add=static function(string $stamp,int $qty,?int $slot=null) use (&$bins,$zone,$utc):void {
        $slot??=quarterSlot((new DateTimeImmutable($stamp,$utc))->setTimezone($zone));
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
        foreach ($trades as $trade) if (isset($trade['pieces'])) $add($trade['market_at'],$trade['pieces'],$trade['slot']??null);
        if (array_sum($bins)!==$total) return null;
    }
    return $bins;
}

function volumeRating(int $current,array $history):?array {
    $total=array_sum($history);
    if (!$history || $total<=0) return null;
    $mean=$total/count($history);
    $ratio=$current/$mean;
    return ['level'=>$ratio<0.8?'low':($ratio>1.2?'high':'normal'),'days'=>count($history),
        'current'=>$current,'mean'=>round($mean),'percent'=>(int)round($ratio*100),
        'historyTotal'=>$total,'exactPercent'=>100*$current*count($history)/$total];
}

function profileFile(string $folder,string $asset,string $venue,string $day):string {
    return $folder.'/volume-profiles/'.hash('sha256',$asset.'|'.$venue.'|'.$day).'.json';
}

function profileVersion(array $row):array {
    return array_map('strval',[$row['source_id'],$row['observed_at'],$row['pieces'],$row['basis']]);
}

function rating(PDO $db,string $folder,DateTimeImmutable $now,string $isin):?array {
    require_once __DIR__.'/market_volume_batch.php';
    $assets=[['isin'=>$isin]];
    $batch=registeredRatings($db,$folder,$now,$assets);
    $entry=$batch['items'][$isin]??null;
    if (isset($entry['error'])) throw new \RuntimeException('volume_rating');
    return $entry['rating']??null;
}

function comparableRows(array $rows,array $venues,string $date,int $slot,DateTimeZone $berlin):bool {
    $utc=new DateTimeZone('UTC');
    foreach ($venues as $venue=>$basis) {
        $row=$rows[$venue]??null;
        if (!$row || $row['source_id']!=$basis['source_id'] || $row['basis']!==$basis['basis']) return false;
        if (!empty($basis['groupFinal']) && !empty($row['groupFinal'])) continue;
        $end=(new DateTimeImmutable($row['verifiedUntil']??$row['observed_at'],$utc))->setTimezone($berlin);
        if ($end->format('Y-m-d')!==$date || quarterSlot($end)<$slot) return false;
    }
    return true;
}

// A venue-only estimate never replaces the full comparison or changes its denominator.
function venueFlow(?array $part,int $slot,int $total,string $basis):array {
    $data=EMPTY_FLOW+['ticks'=>0,'trades'=>0,'noPrice'=>0,'offQuote'=>0,'noTick'=>0];
    foreach (['slots','audit'] as $group) foreach ($part[$group]??[] as $k=>$bucket) {
        if ($k>=$slot) continue;
        foreach ($bucket as $field=>$value) if (isset($data[$field])) $data[$field]+=$value;
    }
    $matched=$data['buy']+$data['sell'];
    $reason=match(true) {
        $total===0=>'empty',
        $basis==='session_snapshot'=>'snapshot',
        $part===null=>'pending',
        $matched>$total=>'invalid',
        $data['count']<5=>'count',
        $matched*2<$total=>'coverage',
        default=>null,
    };
    return $data+['total'=>$total,'unknown'=>max(0,$total-$matched),
        'covered'=>$total?round(100*$matched/$total,1):0,'reason'=>$reason,
        'tradesKnown'=>isset($part['audit'])];
}

function pressureSummary(array $venues,int $total):array {
    $all=EMPTY_FLOW+['ticks'=>0];
    $best=null;
    $largest=0;
    $contributors=[];
    ksort($venues);
    foreach ($venues as $mic=>$entry) {
        if ($entry['reason']==='invalid') return ['pressure'=>null,'venuePressure'=>null];
        foreach ($all as $key=>$v) $all[$key]+=$entry[$key];
        $matched=$entry['buy']+$entry['sell'];
        if ($matched) $contributors[]=$mic;
        if ($entry['reason']!==null || $matched<=$largest) continue;
        $candidate=pressureLevel($entry,$entry['total']);
        if (!$candidate) continue;
        $largest=$matched;
        $best=$candidate+['mic'=>$mic];
    }
    $full=pressureLevel($all,$total);
    if ($full) {
        $full['contributors']=$contributors;
        $full['limited']=($all['buy']+$all['sell'])*5<$total*4;
    }
    return ['pressure'=>$full,'venuePressure'=>$full?null:$best];
}

/** All venues must be comparable up to the oldest observation, in Berlin time. */
function evaluateSessions(DateTimeImmutable $local,array $sessions,callable $profile):?array {
    $berlin=$local->getTimezone();
    $today=$local->format('Y-m-d');
    $venues=$sessions[$today]??[];
    if (!$venues) return null;
    $time=volumeCutoff($local,$venues);
    if ($time===null) return null;
    [$slot]=$time;
    $byVenue=[];
    $totals=[];
    foreach ($sessions as $date=>$rows) {
        // Sessions are newest first. Historical profiles need a comparable value today.
        if ($date!==$today && !isset($totals[$today])) return null;
        if (count($totals)>=11) break;
        if (!comparableRows($rows,$venues,$date,$slot,$berlin)) continue;
        $sum=0;
        foreach ($rows as $r) {
            [$bins,$part]=$profile($r);
            if ($bins===null) continue 2;
            $early=array_filter($bins,static fn($k)=>$k<$slot,ARRAY_FILTER_USE_KEY);
            if (!$early && (int)$r['pieces']>0) continue 2;
            $amount=array_sum($early);
            if ($date===$today) $byVenue[$r['venue']]=venueFlow($part,$slot,$amount,$r['basis']);
            $sum+=$amount;
        }
        $totals[$date]=$sum;
    }
    if (!isset($totals[$today])) return null;
    $current=$totals[$today];unset($totals[$today]);
    $rating=volumeRating($current,$totals);
    if ($rating!==null) {
        $rating+=pressureSummary($byVenue,$current);
        $rating['pressureVenues']=$byVenue;
        $rating['until']=sprintf('%02d:%02d',intdiv($slot,4),($slot%4)*15);
        $rating['venues']=array_keys($venues);
    }
    return $rating;
}

/** Only expose matched quantities from the same verified profile as the plotted volume. */
function detailDirections(array $bins,?array $flow):array {
    $result=[];
    if (!is_array($flow['slots']??null)) return [];
    foreach ($flow['slots'] as $slot=>$entry) {
        if (!isset($bins[$slot]) || !is_array($entry)) continue;
        $buy=$entry['buy']??null;
        $sell=$entry['sell']??null;
        if (!is_int($buy) || !is_int($sell) || $buy<0 || $sell<0 ||
            $buy+$sell<=0 || $buy+$sell>$bins[$slot]) continue;
        $result[$slot]=['buy'=>$buy,'sell'=>$sell];
    }
    return $result;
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
    require_once __DIR__.'/market_volume_batch.php';
    $sessions=[]; $profiles=[]; $directions=[];
    foreach ($query as $row) {
        $date=$row['session_date'];
        $mic=$row['venue'];
        $row['asset_id']=$assetId;
        $flow=null;
        $bins=preparedBins($folder,$row,$flow);
        if ($date===$day && $row['basis']==='executions' && $bins && $flow) {
            $directions[$mic]=detailDirections($bins,$flow);
        }
        $profiles[$date][$mic]=$bins ?? intervals($db,$folder,$assetId,$isin,$row,true);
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
    $result=['status'=>'ok','isin'=>$isin,'daily_volume'=>$history[$day]??null,'sessions'=>array_values($history)];
    if ($directions && isset($result['daily_volume'])) $result['daily_volume']['directions']=$directions;
    try {
        require_once __DIR__.'/market_focus_facts.php';
        $result['fundamentals']=\Mosa2\MarketFocus\facts($db,$assetId);
    } catch (\Throwable) {
        $result['fundamentals']=null;
    }
    try {
        require_once __DIR__.'/nasdaq_monthly.php';
        $result['nasdaq_monthly']=\Mosa2\NasdaqMonthly\detail($db,$folder,$isin);
    } catch (\Throwable) {
        $result['nasdaq_monthly']=null;
    }
    return $result;
}

function persistSession(PDO $db,string $folder,DateTimeImmutable $now,string $assetId,string $isin,?callable $confirm=null):array {
    $day=$now->setTimezone(new DateTimeZone('Europe/Berlin'))->format('Y-m-d');
    $utc=new DateTimeZone('UTC');
    $db->beginTransaction();
    try {
        require_once __DIR__.'/market_volume_batch.php';
        $profilesByVenue=[];
        $venues=reported($db,$folder,$now,$assetId,$profilesByVenue,$confirm)[$isin]??[];
        $snapshot=snapshot($db,$folder,$now,$assetId)[$isin]??null;
        if ($snapshot!==null) {
            $snapshot['coverage']='partial';
            try {
                if ($confirm && $confirm($folder,$now,$assetId,$isin,$snapshot,[])===true) $snapshot['coverage']='complete';
            } catch (\Throwable) { /* A missing second snapshot is not a close. */ }
            $venues[$snapshot['mic']]=$snapshot;
        }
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
                $volume['coverage'],$market->format('Y-m-d H:i:s.u'),$observed->format('Y-m-d H:i:s.u')]);
        }
        $db->commit();
    } finally {
        if ($db->inTransaction()) $db->rollBack();
    }
    $directory=$folder.'/volume-profiles';
    if (!is_dir($directory) && !@mkdir($directory,0750) && !is_dir($directory)) throw new \RuntimeException('volume_profile_dir');
    $profiles=$db->prepare('SELECT * FROM m2_market_session_volumes WHERE asset_id=? AND session_date=?');
    $profiles->execute([$assetId,$day]);
    $rows=$profiles->fetchAll(PDO::FETCH_ASSOC);
    $active=[];
    foreach ($rows as $row) {
        $row['provider']=$venues[$row['venue']]['source']??'';
        if (!$row['provider']) continue;
        $bins=$profilesByVenue[$isin][$row['venue']]??null;
        if ($row['basis']==='executions' && $bins!==null && array_sum($bins)===(int)$row['pieces']
            && preparedBins($folder,$row)===null) {
            publishVolume(profileFile($folder,$assetId,$row['venue'],$day),[
                'version'=>profileVersion($row),'bins'=>$bins,'limit'=>false,'before'=>null,'flow'=>null,
            ]);
        }
        $active[$row['venue']]=$row;
    }
    if (!$active) return [];
    return $active;
}
