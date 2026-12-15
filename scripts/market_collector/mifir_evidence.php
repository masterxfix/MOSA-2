<?php
declare(strict_types=1);
namespace Mosa2\MarketFiles;

use PDO;
use RuntimeException;
use function Mosa2\Phase2\check;

const BACKEND='dogado_private_market_ndjson_gzip_v1';

function store(PDO $db,string $source,string $asset,string $isin,array $file,array $evidence,string $folder):void {
    $sha=$evidence['sha'];
    check(preg_match('/^[0-9a-f]{64}$/D',$sha)===1,'market_evidence_hash');
    $path=substr($sha,0,2).'/'.$sha.'.ndjson.gz';
    $local=$folder.'/'.$path;
    check(realpath($local)===$local && filesize($local)===$evidence['bytes'] && hash_file('sha256',$local)===$sha,
        'market_evidence_readback');
    $key=hash('sha256',implode("\n",['mifir_minute_v1',$source,$isin,$file['name'],$file['sha']]));
    $existing=$db->prepare('SELECT HEX(f.payload_sha256),HEX(d.sha256) FROM m2_provider_fetches f JOIN m2_files d ON d.id=f.file_id WHERE f.fetch_key=UNHEX(?)');
    $existing->execute([$key]);
    if($row=$existing->fetch(PDO::FETCH_NUM)){
        check(strtolower($row[0])===$file['sha'] && strtolower($row[1])===$sha,'market_evidence_conflict');
        return;
    }
    $insert=$db->prepare("INSERT INTO m2_files
        (entity_id,source_id,storage_backend,storage_key,mime_type,byte_size,sha256,observed_at,created_at)
        VALUES (?,?,?,?,'application/gzip',?,UNHEX(?),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6))");
    $insert->execute([$asset,$source,BACKEND,$path,$evidence['bytes'],$sha]);
    $fileId=$db->lastInsertId();
    $insert=$db->prepare("INSERT INTO m2_provider_fetches
        (fetch_key,source_id,asset_id,file_id,payload_sha256,payload_bytes,content_type,observed_at,http_status,parser_key,parser_version,parse_status,created_at)
        VALUES (UNHEX(?),?,?,?,UNHEX(?),?,?,UTC_TIMESTAMP(6),200,?,'1','parsed',UTC_TIMESTAMP(6))");
    // Include the official feed and minute in the parser key for traceability.
    $parser=$file['parser']??'mifir_'.preg_replace('/\.(zip|json\.gz)$/D','',$file['name']);
    $insert->execute([$key,$source,$asset,$fileId,$file['sha'],$file['bytes'],($file['mime']??(str_ends_with($file['name'],'.zip')?'application/zip':'application/gzip')),$parser]);
}

function ingest(PDO $db,string $python,string $folder,string $source,array $assets,string $provider):array {
    $q=$db->prepare("SELECT stream_key,cursor_value,updated_at FROM m2_sync_checkpoints WHERE source_id=? AND stream_key LIKE 'mifir:%'");
    $q->execute([$source]);
    $cursors=[];$attempts=[];
    foreach($q->fetchAll(PDO::FETCH_ASSOC) as $item){
        $feed=substr($item['stream_key'],6);
        $cursors[$feed]=$item['cursor_value'];$attempts[$feed]=$item['updated_at'];
    }
    $settlement=null;
    $local=new \DateTimeImmutable('now',new \DateTimeZone('Europe/Berlin'));
    if ($provider==='euronext_delayed' && $local->format('H:i')>='17:16') {
        try { $settlement=\Mosa2\SessionClose\due($db,$folder,$assets,$local); }
        catch (\Throwable) { $settlement=null; }
    }
    $process=proc_open([$python,dirname(__DIR__).'/market_file_ingestion.py'],[['pipe','r'],['pipe','w'],['file','/dev/null','a']],$pipes);
    if(!is_resource($process))throw new RuntimeException('market_evidence_process');
    try{
        $payload=json_encode(['settlement'=>$settlement,'php_binary'=>PHP_BINARY,'provider'=>$provider,'directory'=>$folder,'isins'=>array_keys($assets),'cursors'=>(object)$cursors,'attempts'=>(object)$attempts],JSON_THROW_ON_ERROR);
        check(fwrite($pipes[0],$payload)===strlen($payload),'market_evidence_input');
        fclose($pipes[0]);
        $report=stream_get_contents($pipes[1]);
        fclose($pipes[1]);
    }finally{
        foreach($pipes as $pipe)if(is_resource($pipe))fclose($pipe);
        $status=proc_close($process);
    }
    check($status===0,'market_evidence_download');
    $streams=json_decode($report,true,32,JSON_THROW_ON_ERROR);
    $update=$db->prepare("INSERT INTO m2_sync_checkpoints (source_id,stream_key,cursor_value,updated_at)
        VALUES (?,?,?,UTC_TIMESTAMP(6)) ON DUPLICATE KEY UPDATE cursor_value=?,updated_at=UTC_TIMESTAMP(6)");
    $summary=[];
    if ($settlement && isset($streams['settlement'])) {
        $result=$streams['settlement'];
        unset($streams['settlement']);
        try {
            \Mosa2\SessionClose\remember($folder,$settlement,$result,$local);
            $summary['settlement']=['feed'=>$settlement,'status'=>$result['status'],'matched'=>count($result['assets']??[])];
        } catch (\Throwable) { $summary['settlement']=['status'=>'unavailable']; }
    }
    foreach($streams as $feed=>$result){
        $euro=$provider==='euronext_delayed';
        $pattern=$euro?'/^(AMS|BRU|DUB|LIS|MIL|OSL|PAR)-(EQUITIES|ETFS_FUNDS)$/D':'/^(DGAT|DFRA|DETR)-(pretrade|posttrade)$/D';
        $nordic=$provider==='nasdaq_nordic_delayed';
        $london=$provider==='london_stock_exchange_delayed';
        if($london)$pattern='/^XLON-(pre|post)$/D';
        if($nordic)$pattern='/^(NordicEquity|BalticEquity|NordicETP)-(pretrade|posttrade)$/D';
        check(preg_match($pattern,$feed)===1,'market_evidence_stream');
        $count=0;
        foreach($result['files'] as $file){
            $suffix=$nordic?'T[0-9]{4}':'T[0-9]{2}_[0-9]{2}'.($london?'\.csv':($euro?'\.zip':'\.json\.gz'));
            check(preg_match('/^'.preg_quote($feed,'/').'-[0-9]{4}-[0-9]{2}-[0-9]{2}'.$suffix.'$/D',$file['name'])===1,'market_evidence_filename');
            $db->beginTransaction();
            try{
                if(!empty($file['gap_from'])){
                    $event=$db->prepare("INSERT INTO m2_events (event_type,source_id,occurred_at,observed_at,metadata_json,created_at)
                        VALUES ('market_publication_gap',?,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),?,UTC_TIMESTAMP(6))");
                    $event->execute([$source,json_encode(['stream'=>$feed,'last'=>$file['gap_from'],'resumed'=>$file['name']],JSON_THROW_ON_ERROR)]);
                }
                foreach($file['assets'] as $isin=>$evidence){
                    check(isset($assets[$isin]),'market_evidence_registered');
                    store($db,$source,$assets[$isin]['id'],$isin,$file,$evidence,$folder);
                    $count+=$evidence['records'];
                }
                $update->execute([$source,'mifir:'.$feed,$file['name'],$file['name']]);
                $db->commit();
                if ($feed==='DETR-posttrade' || $feed==='DGAT-posttrade') {
                    try {
                        $journal=\Mosa2\SessionClose\advance(\Mosa2\SessionClose\state($folder,$feed),$feed,$file,$assets);
                        \Mosa2\DayVolume\publishVolume(\Mosa2\SessionClose\path($folder,$feed),$journal);
                    } catch (\Throwable) { $summary['continuity']='unavailable'; }
                }
            }finally{if($db->inTransaction())$db->rollBack();}
        }
        if($result['files']===[] && $euro){
            $attempt=$db->prepare("INSERT INTO m2_sync_checkpoints (source_id,stream_key,updated_at) VALUES (?,?,UTC_TIMESTAMP(6))
                ON DUPLICATE KEY UPDATE updated_at=UTC_TIMESTAMP(6)");
            $attempt->execute([$source,'mifir:'.$feed]);
        }
        $summary[$feed]=['files'=>count($result['files']),'records'=>$count,'status'=>$result['status']];
    }
    return $summary;
}

/** Extract one price from a publication, keeping the complete record in evidence. */
function candidate(array $row,string $isin):?array {
    $london=isset($row['mifidPrice'],$row['mifidQuantity']);
    if($london){
        if(($row['venueOfExecution']??null)!=='XLON'||!in_array($row['priceNotation']??null,['','MONE'],true))return null;
        $row['price']=$row['mifidPrice'];$row['quantity']=$row['mifidQuantity'];
        $row['flags']=trim($row['mifidFlags']??'',',');$row['priceNotation']='MONE';
    }
    $nordic=isset($row['Instrument identification code']);
    if($nordic){
        // A single book side is valuable evidence. It is never a two-sided quote.
        if(!isset($row['Trading date and time'])||($row['Missing Price']??'')!=='')return null;
        $row=['instrumentIdentificationCode'=>$row['Instrument identification code'],'priceNotation'=>$row['Price notation']??null,
              'priceCurrency'=>$row['Price currency']??null,'venueOfExecution'=>$row['Venue of execution']??null,
              'quantity'=>$row['Quantity']??null,'transactionIdentificationCode'=>$row['Transaction identification code']??null,
              'price'=>$row['Price']??null,'flags'=>$row['Flags']??'','tradingDateAndTime'=>$row['Trading date and time']];
    }
    $euronext=isset($row['MifidInstrumentID']);
    if($euronext){
        if(($row['MmtModificationIndicator']??null)!=='-' || ($row['MissingPrice']??'')!=='' ||
            ($row['MmtContributionToPrice']??null)!=='-')return null;
        $row=['instrumentIdentificationCode'=>$row['MifidInstrumentID'],'priceNotation'=>$row['MifidPriceNotation']??null,
              'priceCurrency'=>$row['MifidCurrency']??null,'venueOfExecution'=>$row['Venue']??null,
              'quantity'=>$row['MifidQuantity']??null,'transactionIdentificationCode'=>$row['TradeUniqueIdentifier']??null,
              'price'=>$row['MifidPrice']??null,'tradingDateAndTime'=>$row['TradingDateTime']??null];
    }
    if(($row['instrumentIdentificationCode']??null)!==$isin || ($row['priceNotation']??null)!=='MONE'
        || !preg_match('/^[A-Z]{3}$/D',$row['priceCurrency']??''))return null;
    $quote=isset($row['side']);
    $venue=$row[$quote?'venue':'venueOfExecution']??null;
    if(!is_string($venue)||!preg_match('/^[A-Z0-9]{4}$/D',$venue))return null;
    if($quote){
        $bids=$row['side']['BUYI']??[];$asks=$row['side']['SELL']??[];
        // Some auctions publish several levels. A midpoint requires two executable top prices.
        $top=static function(array $levels,bool $buy):?array{
            $best=null;
            foreach($levels as $level){
                if(!is_array($level)||!is_numeric($level['quantity']??null)||$level['quantity']<=0
                    ||\Mosa2\IsinQuote\asPrice($level['price']??null)===null||!is_string($level['updateDateAndTime']??null))continue;
                if($best===null||($buy?$level['price']>$best['price']:$level['price']<$best['price']))$best=$level;
            }
            return $best;
        };
        $bid=$top($bids,true);$ask=$top($asks,false);
        if($bid===null||$ask===null||$bid['price']>$ask['price'])return null;
        $stamp=min($bid['updateDateAndTime'],$ask['updateDateAndTime']);
        $fields=['bid'=>$bid['price'],'ask'=>$ask['price'],'mid'=>($bid['price']+$ask['price'])/2];
    }else{
        if(!is_numeric($row['quantity']??null)||$row['quantity']<=0||!is_string($row['transactionIdentificationCode']??null)
            ||trim((string)($row['flags']??''))!=='' && trim((string)$row['flags'])!=='ALGO')return null;
        $fields=['price'=>$row['price']??null];$stamp=$row['tradingDateAndTime']??null;
    }
    if(!is_string($stamp)||!preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/D',$stamp))return null;
    $kind=$quote?'quote':'trade';
    $provider=($london?'lseg_':($euronext?'euronext_':($nordic?'nasdaq_':'mifir_'))).strtolower($venue).'_'.$kind.'_'.strtolower($row['priceCurrency']);
    return $fields+['provider_key'=>$provider,'source_key'=>$provider,'isin'=>$isin,'venue_key'=>$venue,
        'currency'=>$row['priceCurrency'],'available'=>true,'quoted_at'=>$stamp,'data_type'=>$quote?'quote':'last_trade'];
}

function recent(PDO $db,string $folder,string $asset,string $source,string $isin,array $units):?array {
    $q=$db->prepare("SELECT d.storage_key,HEX(d.sha256) AS sha,f.observed_at FROM m2_provider_fetches f
        JOIN m2_files d ON d.id=f.file_id WHERE f.asset_id=? AND f.source_id=? AND f.observed_at>=UTC_TIMESTAMP(6)-INTERVAL 30 MINUTE
        AND d.storage_backend=? ORDER BY f.observed_at DESC,f.id DESC LIMIT 36");
    $q->execute([$asset,$source,BACKEND]);
    $now=new \DateTimeImmutable('now',new \DateTimeZone('UTC'));
    $best=null;
    foreach($q->fetchAll(PDO::FETCH_ASSOC) as $file){
        $sha=strtolower($file['sha']);$key=substr($sha,0,2).'/'.$sha.'.ndjson.gz';
        if($file['storage_key']!==$key)continue;
        $path=$folder.'/'.$key;
        if(realpath($path)!==$path||hash_file('sha256',$path)!==$sha)throw new RuntimeException('market_evidence_readback');
        $stream=gzopen($path,'rb');
        if($stream===false)throw new RuntimeException('market_evidence_open');
        try{
            while(($line=gzgets($stream,1048577))!==false){
                $row=json_decode($line,true,64,JSON_THROW_ON_ERROR);
                $data=candidate($row,$isin);if($data===null)continue;
                $p=$data['provider_key'];
                $fact=\Mosa2\MarketSources\fact($data,$p,$isin,[$p=>true],[$p=>$file['observed_at']],$now,1800,$units);
                if($fact===null)continue;
                if($best===null||[$fact['market_at'],$fact['bid']!==null,$fact['provider']]>[$best['market_at'],$best['bid']!==null,$best['provider']])$best=$fact;
            }
        }finally{gzclose($stream);}
    }
    return $best;
}

function sourceForFact(PDO $db,array $fact):bool {
    $key='provider:'.$fact['provider'];
    $q=$db->prepare('SELECT enabled,source_type FROM m2_sources WHERE source_key=?');
    $q->execute([$key]);
    if($row=$q->fetch(PDO::FETCH_ASSOC))return (int)$row['enabled']===1&&$row['source_type']==='market_data';
    $q=$db->prepare("INSERT INTO m2_sources (source_key,source_type,display_name,base_url,enabled,created_at,updated_at)
        VALUES (?,'market_data',?,?,1,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6))");
    $euronext=str_starts_with($fact['provider'],'euronext_');
    $nasdaq=str_starts_with($fact['provider'],'nasdaq_');
    $q->execute([$key,(str_starts_with($fact['provider'],'lseg_')?'LSEG':($euronext?'Euronext':($nasdaq?'Nasdaq':'Deutsche Börse'))).' · '.$fact['venue_key'],
        $euronext?'https://marketdata.euronext.com/data-reporting-service/trades-file':($nasdaq?'https://tradereports.nasdaq.com/':(str_starts_with($fact['provider'],'lseg_')?'https://dmd.lseg.com/':'https://mfs.deutsche-boerse.com/'))]);
    return true;
}
