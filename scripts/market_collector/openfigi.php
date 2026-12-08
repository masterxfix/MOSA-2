<?php
declare(strict_types=1);
namespace Mosa2\MarketFiles;

use PDO;
use function Mosa2\Phase2\check;
require_once dirname(__DIR__,2).'/api/market_listing_hints.php';

/** HKEX equity HKD counters use 0xxxx; 8xxxx is the separate RMB counter. */
function hongKongSymbols(array $doc,string $isin):array {
    if (($doc['request']['idType']??'')!=='ID_ISIN' || ($doc['request']['idValue']??'')!==$isin) return [];
    $symbols=[];
    foreach ($doc['mapping']['data']??[] as $item) {
        $ticker=$item['ticker']??null;
        if (($item['marketSector']??'')!=='Equity' || ($item['exchCode']??'')!=='HK'
            || !preg_match('/^BBG[A-Z0-9]{9}$/D',$item['figi']??'') || !is_string($ticker)
            || !preg_match('/^(?:0[0-9]{4}|[0-9]{1,4})$/D',$ticker) || (int)$ticker===0) continue;
        $symbols['hkex:'.(int)$ticker]=true;
    }
    return count($symbols)===1 ? array_keys($symbols) : [];
}

function mappingResponse(string $body,array $isins):array {
    $reply=json_decode($body,true,64,JSON_THROW_ON_ERROR);
    check(is_array($reply)&&array_is_list($reply)&&count($reply)===count($isins),'figi_response_count');
    $result=[];
    foreach($isins as $i=>$isin){
        $item=$reply[$i];
        if(!is_array($item)||!is_array($item['data']??null)||!array_is_list($item['data']))continue;
        foreach($item['data'] as $entry)if(!is_array($entry)||!is_string($entry['figi']??null))continue 2;
        $result[$isin]=$item;
    }
    return $result;
}

/** One batch in the existing locked tick. Multiple listings remain attributed to the requested ISIN. */
function identifiers(PDO $db,string $folder,string $source):array {
    $q=$db->prepare("SELECT i.normalized_value,i.asset_id FROM m2_asset_identifiers i JOIN m2_assets a ON a.entity_id=i.asset_id
        JOIN m2_entities e ON e.id=i.asset_id LEFT JOIN m2_sync_checkpoints c
          ON c.source_id=? AND c.stream_key=CONCAT('mapping:',i.normalized_value)
        WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
          AND (i.valid_from IS NULL OR i.valid_from<=UTC_TIMESTAMP()) AND a.status='active' AND e.status='active'
          AND (c.watermark_at IS NULL OR c.watermark_at<=UTC_TIMESTAMP()) AND NOT EXISTS
          (SELECT 1 FROM m2_sync_checkpoints throttle WHERE throttle.source_id=? AND throttle.stream_key='scheduled_market_cooldown'
            AND throttle.watermark_at>UTC_TIMESTAMP())
        ORDER BY COALESCE(c.watermark_at,'1970-01-01'),i.normalized_value LIMIT 10");
    $q->execute([$source,$source]);$assets=$q->fetchAll(PDO::FETCH_KEY_PAIR);
    if(!$assets)return ['status'=>'up_to_date'];
    $jobs=array_map(static fn($isin)=>['idType'=>'ID_ISIN','idValue'=>$isin],array_keys($assets));
    $curl=curl_init('https://api.openfigi.com/v3/mapping');$retry=null;
    curl_setopt_array($curl,[CURLOPT_POST=>true,CURLOPT_POSTFIELDS=>json_encode($jobs,JSON_THROW_ON_ERROR),
        CURLOPT_HTTPHEADER=>['Content-Type: application/json','Accept: application/json'],CURLOPT_RETURNTRANSFER=>true,
        CURLOPT_FOLLOWLOCATION=>false,CURLOPT_CONNECTTIMEOUT=>4,CURLOPT_TIMEOUT=>9,
        CURLOPT_HEADERFUNCTION=>static function($h,$line)use(&$retry){
            if(stripos($line,'Retry-After:')===0)$retry=trim(substr($line,12));return strlen($line);
        }]);
    $body=curl_exec($curl);$status=curl_getinfo($curl,CURLINFO_RESPONSE_CODE);
    if(in_array($status,[401,403,429],true))\Mosa2\MosaMarket\deferSource($db,$source,$status,$retry);
    if($status!==200||!is_string($body)||strlen($body)>8*1024*1024)return ['status'=>'unavailable','http'=>$status];
    $result=mappingResponse($body,array_keys($assets));
    $file=['name'=>'openfigi_mapping','parser'=>'openfigi_isin_mapping','sha'=>hash('sha256',$body),'bytes'=>strlen($body),'mime'=>'application/json'];
    $next=$db->prepare("INSERT INTO m2_sync_checkpoints (source_id,stream_key,cursor_value,watermark_at,updated_at)
        VALUES (?,?,?,TIMESTAMPADD(DAY,?,UTC_TIMESTAMP()),UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE
        cursor_value=?,watermark_at=TIMESTAMPADD(DAY,?,UTC_TIMESTAMP()),updated_at=UTC_TIMESTAMP()");
    $count=0;
    $db->beginTransaction();
    try{
        foreach($assets as $isin=>$asset){
            $found=isset($result[$isin]);$days=$found?7:1;$status=$found?'mapped':'no_mapping';
            if($found){
                $data=saveDocument($folder,['request'=>['idType'=>'ID_ISIN','idValue'=>$isin],'mapping'=>$result[$isin]]);
                store($db,$source,(string)$asset,$isin,$file,$data,$folder);$count+=count($result[$isin]['data']);
            }
            $next->execute([$source,'mapping:'.$isin,$status,$days,$status,$days]);
        }
        $db->commit();
    }finally{if($db->inTransaction())$db->rollBack();}
    return ['status'=>'ok','assets'=>count($result),'listings'=>$count];
}
