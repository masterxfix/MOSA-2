<?php
declare(strict_types=1);
namespace Mosa2\ListingHints;

use PDO;

// Venue-specific OpenFIGI equity codes (www.openfigi.com/about/exchange-codes).
// Country composites such as US, GR and CN do not establish a trading venue.
const EXCHANGES=[
    'AN'=>'ASX','AT'=>'Australian SE','NO'=>'Oslo Børs','HK'=>'Hongkong','GY'=>'Xetra','GF'=>'Frankfurt',
    'UN'=>'NYSE','UQ'=>'Nasdaq Global Market','UR'=>'Nasdaq Capital Market','UW'=>'Nasdaq Global Select',
    'LN'=>'London','CT'=>'Toronto','JT'=>'Tokio','SE'=>'SIX Swiss Exchange','FP'=>'Euronext Paris',
];

function venues(array $doc,string $isin):array {
    if(($doc['request']['idType']??null)!=='ID_ISIN'||($doc['request']['idValue']??null)!==$isin)return [];
    $result=[];
    foreach($doc['mapping']['data']??[] as $item){
        if(($item['marketSector']??null)!=='Equity')continue;
        $code=$item['exchCode']??'';
        $figi=$item['figi']??'';
        if(!isset(EXCHANGES[$code])||!is_string($figi)||!preg_match('/^BBG[A-Z0-9]{9}$/D',$figi))continue;
        $result[$code]=['name'=>EXCHANGES[$code],'figi'=>$figi];
    }
    uasort($result,static fn($a,$b)=>strcmp($a['name'],$b['name']));
    return array_values($result);
}

function lookup(PDO $db,string $folder,array $isins,?callable $project=null):array {
    if(!$isins)return [];
    $marks=implode(',',array_fill(0,count($isins),'?'));
    $q=$db->prepare("SELECT i.normalized_value isin,f.id,d.storage_key,LOWER(HEX(d.sha256)) sha
        FROM m2_sources s JOIN m2_provider_fetches f ON f.source_id=s.id
        JOIN m2_asset_identifiers i ON i.asset_id=f.asset_id
        JOIN m2_files d ON d.id=f.file_id AND d.entity_id=i.asset_id AND d.source_id=s.id
        JOIN m2_sync_checkpoints c ON c.source_id=s.id AND c.stream_key=CONCAT('mapping:',i.normalized_value)
        WHERE s.source_key='provider:openfigi' AND c.cursor_value='mapped'
          AND c.updated_at>=UTC_TIMESTAMP()-INTERVAL 8 DAY AND f.parser_key='openfigi_isin_mapping'
          AND i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
          AND i.normalized_value IN ($marks) AND d.storage_backend='dogado_private_market_ndjson_gzip_v1'
          AND d.byte_size BETWEEN 1 AND 262144 ORDER BY f.id DESC");
    $q->execute($isins);
    $out=[];
    foreach($q as $file){
        $isin=$file['isin'];
        if(isset($out[$isin]))continue;
        $out[$isin]=[];
        $key=substr($file['sha'],0,2).'/'.$file['sha'].'.ndjson.gz';
        if($key!==$file['storage_key'])continue;
        $wire=@file_get_contents($folder.'/'.$key,false,null,0,262145);
        if($wire===false||hash('sha256',$wire)!==$file['sha'])continue;
        $json=@gzdecode($wire,2097152);
        $doc=$json===false?null:json_decode($json,true);
        if(is_array($doc))$out[$isin]=$project===null?venues($doc,$isin):$project($doc,$isin);
    }
    return $out;
}
