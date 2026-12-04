<?php
declare(strict_types=1);
namespace Mosa2\DayVolume;

use DateTimeImmutable;
use DateTimeZone;
use PDO;

function pieces(array $doc,string $isin,DateTimeImmutable $day):?array {
    $data=$doc['evidence']??[];
    if(($doc['request']??null)!=='boerse_frankfurt_trade'||($doc['isin']??null)!==$isin
        ||($data['isin']??null)!==$isin||($data['mic']??null)!=='XFRA'||($data['tradedInPercent']??false)===true)return null;
    $qty=$data['turnoverInPieces']??null;
    $stamp=$data['timestampLastPrice']??'';
    if(!is_numeric($qty)||!is_finite((float)$qty)||(float)$qty<0||!is_string($stamp)
        ||!preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/D',$stamp))return null;
    try{$local=(new DateTimeImmutable($stamp))->setTimezone($day->getTimezone());}
    catch(\Exception){return null;}
    if($local->format('Y-m-d')!==$day->format('Y-m-d'))return null;
    return ['mic'=>'XFRA','pieces'=>$qty,'market_at'=>$stamp];
}

function registered(PDO $db,string $folder,DateTimeImmutable $now):array {
    $today=$now->setTimezone(new DateTimeZone('Europe/Berlin'))->setTime(0,0);
    // One source/time index range, then one archived snapshot per asset.
    $q=$db->prepare("SELECT i.normalized_value AS isin,d.storage_key,LOWER(HEX(d.sha256)) AS sha
        FROM (SELECT f.asset_id,MAX(f.id) AS latest FROM m2_provider_fetches f
          JOIN m2_sources s ON s.id=f.source_id WHERE s.source_key='provider:boerse_frankfurt_api'
          AND f.observed_at>=? AND f.parser_key='market_response_boerse_frankfurt_trade' GROUP BY f.asset_id) a
        JOIN m2_provider_fetches f ON f.id=a.latest
        JOIN m2_files d ON d.id=f.file_id AND d.entity_id=a.asset_id AND d.source_id=f.source_id
        JOIN m2_asset_identifiers i ON i.asset_id=a.asset_id AND i.identifier_type='isin'
          AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
        WHERE d.storage_backend='dogado_private_market_ndjson_gzip_v1' AND d.byte_size BETWEEN 1 AND 65536");
    $q->execute([$today->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s')]);
    $result=[];
    foreach($q as $file){
        $sha=$file['sha'];
        $key=substr($sha,0,2).'/'.$sha.'.ndjson.gz';
        if($key!==$file['storage_key'])continue;
        $wire=@file_get_contents($folder.'/'.$key,false,null,0,65537);
        if($wire===false||hash('sha256',$wire)!==$sha)continue;
        $json=@gzdecode($wire,262144);
        if($json===false)continue;
        $doc=json_decode($json,true);
        $volume=is_array($doc)?pieces($doc,$file['isin'],$today):null;
        if($volume!==null)$result[$file['isin']]=$volume;
    }
    return $result;
}
