<?php
declare(strict_types=1);
namespace Mosa2\MarketFiles;

use DOMDocument;
use DOMElement;
use DOMXPath;
use PDO;
use function Mosa2\Phase2\check;

/** Keep every item field and every table cell, with its source context.
 * Only fields explicitly bound to the selected instrument are labeled as such. */
function instrumentPage(string $body,int $instrument):array {
    $document=new DOMDocument();
    $previous=libxml_use_internal_errors(true);
    try{
        check($document->loadHTML('<?xml encoding="UTF-8">'.$body,LIBXML_NONET|LIBXML_NOERROR|LIBXML_NOWARNING),'market_evidence_html');
    }finally{libxml_clear_errors();libxml_use_internal_errors($previous);}
    $xpath=new DOMXPath($document);
    $fields=[];$tables=[];
    foreach($xpath->query('//*[@field]') as $node){
        $item=$node->getAttribute('item');
        $fields[]=['field'=>$node->getAttribute('field'),'item'=>$item,'value'=>trim($node->textContent),
            'instrument_match'=>preg_match('/^'.preg_quote((string)$instrument,'/').'(@[0-9]+)?$/D',$item)===1];
    }
    foreach($xpath->query('//table') as $table){
        $rows=[];
        foreach($xpath->query('./tr|./tbody/tr|./thead/tr|./tfoot/tr',$table) as $row){
            $values=[];
            foreach($xpath->query('./td|./th',$row) as $cell)$values[]=trim((string)preg_replace('/\s+/u',' ',$cell->textContent));
            if($values!==[])$rows[]=$values;
        }
        if($rows!==[])$tables[]=['id'=>$table->getAttribute('id'),'rows'=>$rows];
    }
    return ['instrument_id'=>$instrument,'fields'=>$fields,'tables'=>$tables];
}

function saveDocument(string $root,array $data):array {
    $wire=gzencode(json_encode($data,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_PRESERVE_ZERO_FRACTION)."\n",5);
    check(is_string($wire),'market_evidence_encode');
    $sha=hash('sha256',$wire);
    $dir=$root.'/'.substr($sha,0,2);
    if(!is_dir($dir))check(mkdir($dir,0700,true)||is_dir($dir),'market_evidence_directory');
    check(realpath($dir)===$dir,'market_evidence_directory');
    $path=$dir.'/'.$sha.'.ndjson.gz';
    if(!is_file($path)){
        $tmp=tempnam($dir,'.m2-');
        check(is_string($tmp)&&dirname($tmp)===$dir,'market_evidence_stage');
        try{
            check(file_put_contents($tmp,$wire,LOCK_EX)===strlen($wire),'market_evidence_write');
            check(rename($tmp,$path),'market_evidence_commit');
        }finally{if(is_file($tmp))unlink($tmp);}
    }
    return ['sha'=>$sha,'bytes'=>strlen($wire)];
}

function responseDocuments(PDO $db,string $folder,string $asset,string $isin,array $registry,array $lab):int {
    $count=0;
    $instrument=$lab['instrument']??[];
    foreach($lab['raw_responses']??[] as $key=>$response){
        $provider=\Mosa2\MarketSources\providerOf($key);
        $body=$response['body']??null;
        if(!isset($registry[$provider])||($response['http_status']??null)!==200||!is_string($body)||$body==='')continue;
        if($key==='lang_schwarz_page'){
            if(($instrument['isin']??null)!==$isin||!is_int($instrument['instrument_id']??null))continue;
            $evidence=instrumentPage($body,$instrument['instrument_id']);
        }elseif($key==='lang_schwarz_search'){
            $json=json_decode($body,true);
            $evidence=array_values(array_filter(\fixlabMosaMarketSourceLabRows($json),static fn($r)=>is_array($r)&&($r['isin']??null)===$isin));
            if($evidence===[])continue;
        }elseif($key==='boerse_frankfurt_trade'){
            $evidence=json_decode($body,true);
            if(!is_array($evidence)||$evidence===[]||isset($evidence['error'])||isset($evidence['isin'])&&$evidence['isin']!==$isin)continue;
        }else continue;
        $file=['name'=>$key,'sha'=>hash('sha256',$body),'bytes'=>strlen($body),'mime'=>$response['content_type'],'parser'=>'market_response_'.$key];
        $saved=saveDocument($folder,['request'=>$key,'isin'=>$isin,'evidence'=>$evidence]);
        $db->beginTransaction();
        try{
            store($db,$registry[$provider]['id'],$asset,$isin,$file,$saved,$folder);
            $db->commit();$count++;
        }finally{if($db->inTransaction())$db->rollBack();}
    }
    return $count;
}
