<?php
declare(strict_types=1);
namespace Mosa2\FocusImport;
use PDO;
use function Mosa2\Phase2\check;
use function Mosa2\Fundamentals\{insert,query,digest};

function parseExchangeRates(string $raw,string $today,?string $target=null): array {
    check(strlen($raw)<=($target===null?65536:262144) && !str_contains(strtoupper($raw),'<!DOCTYPE'),'fx_xml_input');
    $xml=simplexml_load_string($raw,\SimpleXMLElement::class,LIBXML_NONET);
    check($xml!==false,'fx_xml');
    $xml->registerXPathNamespace('gesmes','http://www.gesmes.org/xml/2002-08-01');
    $xml->registerXPathNamespace('e','http://www.ecb.int/vocabulary/2002-08-01/eurofxref');
    $sets=$xml->xpath('/gesmes:Envelope/e:Cube/e:Cube[@time]');
    if($target!==null){
        check(is_array($sets) && count($sets)<=100,'fx_series');
        $sets=array_values(array_filter($sets,static fn($set)=>(string)$set->attributes()['time']===$target));
    }
    check(count($sets)===1,'fx_set');
    $day=(string)$sets[0]->attributes()['time'];
    $date=\DateTimeImmutable::createFromFormat('!Y-m-d',$day,new \DateTimeZone('UTC'));
    check($date && $date->format('Y-m-d')===$day && $day<=$today,'fx_date');
    $rates=[];
    foreach($sets[0]->children('http://www.ecb.int/vocabulary/2002-08-01/eurofxref') as $node){
        $attributes=$node->attributes();
        $ccy=(string)$attributes['currency'];$rate=(string)$attributes['rate'];
        check(preg_match('/^[A-Z]{3}$/D',$ccy) && $ccy!=='EUR' && !isset($rates[$ccy]) && preg_match('/^\d{1,8}(\.\d{1,10})?$/D',$rate) && (float)$rate>0,'fx_value');
        $rates[$ccy]=$rate;
    }
    check(count($rates)>0 && count($rates)<=64,'fx_bound');
    return [$day,$rates];
}

function exchangeRates(PDO $db,PDO $reader,array $feed): int {
    $url='https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
    $raw=$feed['xml'];$archive=$feed['archive'];$hash=hash('sha256',$raw);
    check($archive['durable']===true && $archive['sha256']===$hash && $archive['bytes']===strlen($raw),'fx_evidence');
    $now=gmdate('Y-m-d H:i:s');
    [$day,$rates]=parseExchangeRates($raw,substr($now,0,10),$feed['history_day']??null);
    $stamp=$day.' 16:00:00'; // Post-publication cutoff; never use the rate for earlier trades.
    $db->beginTransaction();
    try{
        $src=query($db,'SELECT id FROM m2_sources WHERE source_key=?',['ecb_euro_reference']);
        $sid=$src[0]['id']??insert($db,'m2_sources',['source_key'=>'ecb_euro_reference','display_name'=>'Europäische Zentralbank','source_type'=>'central_bank_reference','enabled'=>0,'base_url'=>$url,'created_at'=>$now,'updated_at'=>$now]);
        $key=digest(['ecb_euro_reference',$day]);
        $existing=query($db,'SELECT id,HEX(payload_sha256) AS sha FROM m2_provider_fetches WHERE fetch_key=?',[$key]);
        if($existing){
            $fid=$existing[0]['id'];
            // Presentation-only changes in the XML do not revise a fixing. The rows below verify every value.
        }else{
            $file=insert($db,'m2_files',['source_id'=>$sid,'storage_backend'=>'dogado_private_file','storage_key'=>$archive['storage_key'],'mime_type'=>'application/xml','byte_size'=>strlen($raw),'sha256'=>hex2bin($hash),'observed_at'=>$now,'created_at'=>$now]);
            $fid=insert($db,'m2_provider_fetches',['fetch_key'=>$key,'source_id'=>$sid,'file_id'=>$file,'payload_sha256'=>hex2bin($hash),'payload_bytes'=>strlen($raw),'content_type'=>'application/xml','observed_at'=>$now,'http_status'=>200,'parser_key'=>isset($feed['history_day'])?'ecb_history_reference':'ecb_daily_reference','parser_version'=>'1','parse_status'=>'parsed','created_at'=>$now]);
            foreach($rates as $ccy=>$rate)insert($db,'m2_market_fx_rates',['source_id'=>$sid,'fetch_id'=>$fid,'event_key'=>digest(['ecb_daily',$day,$ccy]),'base_currency'=>'EUR','quote_currency'=>$ccy,'rate_type'=>'reference','market_at'=>$stamp,'rate'=>$rate]);
        }
        $verify=static function(PDO $connection)use($fid,$rates){
            $rows=query($connection,'SELECT quote_currency,rate FROM m2_market_fx_rates WHERE fetch_id=?',[$fid]);
            check(count($rows)===count($rates),'fx_count');
            foreach($rows as $row)check(isset($rates[$row['quote_currency']]) && (float)$rates[$row['quote_currency']]===(float)$row['rate'],'fx_conflict');
        };
        $verify($db);$db->commit();
    }finally{if($db->inTransaction())$db->rollBack();}
    $verify($reader);
    return count($rates);
}
