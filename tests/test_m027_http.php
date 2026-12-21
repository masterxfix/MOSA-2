<?php
declare(strict_types=1);
namespace Mosa2\Operations;
require __DIR__.'/../api/market_sources.php';
require __DIR__.'/../scripts/m027/monitor.php';
$t=time();
$sample=['start'=>gmdate('c',$t-5),'end'=>gmdate('c',$t),'items'=>[
    ['result'=>'PASS','http'=>['lang_schwarz_page'=>[302,200,429,429],
        'tradegate_quote'=>[null,503],'PRIVATE?url=redacted'=>[400,0]]],
    ['result'=>'UNAVAILABLE','http'=>['lang_schwarz_page'=>[429],'tradegate_trade'=>[200]]]
]];
$rows=audit([$sample],0,$t);
ensure(count($rows)===1);
$row=$rows[0];
ensure($row['http']===10 && $row['http_failed']===7 && $row['failed']===0 && $row['unavailable']===1);
ensure($row['http_faults']===['lang_schwarz/lang_schwarz_page:429'=>3,'tradegate_bsx/tradegate_quote:no_status'=>1,
    'tradegate_bsx/tradegate_quote:503'=>1,'unknown:400'=>1,'unknown:no_status'=>1]);
ensure(!str_contains(json_encode($rows,JSON_THROW_ON_ERROR),'PRIVATE'));
ensure(audit([$sample],$t-5,$t)===[]);
echo "M027_HTTP_PASS separate failures, redirects, absent status, unknown sources and privacy\n";
