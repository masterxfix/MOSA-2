<?php
declare(strict_types=1);
// Bounded public Nordic file request using the same PHP/cURL runtime as M2.
if (PHP_SAPI !== 'cli' || count($argv) !== 3) exit(2);
[$script,$url,$limitText]=$argv;
if (!ctype_digit($limitText) || ($limit=(int)$limitText)<1 || $limit>32*1024*1024
    || (!in_array(parse_url($url, PHP_URL_HOST), ['dmd.lseg.com','lseg-dmd20-prod-euw2-mdaas-files-bucket.s3.eu-west-2.amazonaws.com'],true) && !preg_match('~^https://tradereports\.nasdaq\.com/api/regulatory/(?:trade-reports|trade-report/download)\?type=(?:PRE|POST)_TRADE&assetClass=(?:EQUITY|BALTIC_EQUITY|ETP)(?:&fileName=(?:NordicEquity|BalticEquity|NordicETP)-(?:pretrade|posttrade)-[0-9T-]+)?$~D',$url))) exit(2);
$client=curl_init($url);
$total=0;
$tooLarge=false;
curl_setopt_array($client,[
    CURLOPT_CONNECTTIMEOUT=>7,CURLOPT_TIMEOUT=>15,CURLOPT_FOLLOWLOCATION=>false,
    CURLOPT_HEADERFUNCTION=>static function($h,string $header)use(&$tooLarge,$limit):int{
        if(preg_match('/^Content-Length:\s*(\d+)/i',$header,$m) && (int)$m[1]>$limit){
            $tooLarge=true;
            return 0;
        }
        return strlen($header);
    },
    CURLOPT_WRITEFUNCTION=>static function($h,string $chunk)use(&$total,$limit):int{
        $total+=strlen($chunk);
        if($total>$limit)return 0;
        return fwrite(STDOUT,$chunk);
    },
]);
if(parse_url($url, PHP_URL_HOST)==='dmd.lseg.com'){
    curl_setopt($client,CURLOPT_USERAGENT,'MOSA2/1.0 (private delayed market data collector)');
}
$ok=curl_exec($client);
$status=(int)curl_getinfo($client,CURLINFO_RESPONSE_CODE);
if($ok===false || $status!==200){
    fwrite(STDERR,($tooLarge || $total>$limit)?'download_size':($ok===false?'curl_'.curl_errno($client):'http_'.$status));
    exit(3);
}
