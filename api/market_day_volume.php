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

function registered(PDO $db,string $folder,DateTimeImmutable $now):array {
    $today=$now->setTimezone(new DateTimeZone('Europe/Berlin'))->setTime(0,0);
    $utc=new DateTimeZone('UTC');
    // Read up to eight distinct recent snapshots per ISIN, allowing a bad latest payload.
    $q=$db->prepare("WITH snapshots AS (
        SELECT f.asset_id,f.source_id,f.file_id,MAX(f.observed_at) AS observed_at,MAX(f.id) AS last_id
        FROM m2_provider_fetches f JOIN m2_sources s ON s.id=f.source_id
        WHERE s.source_key='provider:boerse_frankfurt_api' AND f.observed_at BETWEEN ? AND ?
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
    $q->execute([$today->setTimezone($utc)->format('Y-m-d H:i:s'),$now->setTimezone($utc)->format('Y-m-d H:i:s.u')]);
    $result=[];
    foreach($q as $file){
        if(isset($result[$file['isin']]))continue;
        $sha=$file['sha'];
        $key=substr($sha,0,2).'/'.$sha.'.ndjson.gz';
        if($key!==$file['storage_key'])continue;
        $wire=@file_get_contents($folder.'/'.$key,false,null,0,65537);
        if($wire===false||hash('sha256',$wire)!==$sha)continue;
        $json=@gzdecode($wire,262144);
        if($json===false)continue;
        $doc=json_decode($json,true);
        $observedAt=new DateTimeImmutable($file['observed_at'],$utc);
        $volume=is_array($doc)?pieces($doc,$file['isin'],$today,$observedAt):null;
        if($volume!==null)$result[$file['isin']]=$volume;
    }
    return $result;
}
