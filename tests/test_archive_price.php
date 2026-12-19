<?php
declare(strict_types=1);
namespace Mosa2\ArchivePrice;
require_once __DIR__.'/../api/market_source_engine.php';
require_once __DIR__.'/../api/market_archive_price.php';
require_once __DIR__.'/../api/health.php';
function ensure(bool $ok):void {if(!$ok)throw new \RuntimeException('archive price check failed');}
$isin='DE0007030009';
$received=new \DateTimeImmutable('2026-12-19T18:30:00Z');
$doc=['request'=>'boerse_frankfurt_trade','isin'=>$isin,'evidence'=>[
    'isin'=>$isin,'mic'=>'XFRA','currency'=>['originalValue'=>'EUR'],'tradedInPercent'=>false,
    'timestampLastPrice'=>'2026-12-18T21:58:10+01:00','lastPrice'=>10.345]];
$end=new \DateTimeImmutable('2026-12-25T20:58:10Z');
$ref=trade($doc,$isin,$received,$end);
ensure($ref===['price'=>10.345,'currency'=>'EUR','mic'=>'XFRA','market_at'=>'2026-12-18T20:58:10.000000Z']);
ensure(trade($doc,$isin,$received,$end->modify('+1 second'))===null);
ensure(trade($doc,$isin,$received,$received->modify('-1 second'))===null);
ensure(trade(['request'=>'tradegate_trade']+$doc,$isin,$received,$received)===null);
ensure(trade($doc,'DE0005313704',$received,$received)===null);
foreach([['isin'=>'DE0005313704'],['mic'=>'XETR'],['tradedInPercent'=>true],['currency'=>['originalValue'=>'USD']],
        ['lastPrice'=>0],['lastPrice'=>-2],['lastPrice'=>'1e400'],['timestampLastPrice'=>'2026-11-31T12:00:00Z'],
        ['timestampLastPrice'=>'2026-12-19T20:00:00Z'],['timestampLastPrice'=>'2026-12-18T21:00:00']] as $change){
    $bad=$doc;
    $bad['evidence']=$change+$doc['evidence'];
    ensure(trade($bad,$isin,$received,$received)===null);
}
$sample=\Mosa2\Health\sample(['at'=>1000,'titles'=>10,'matched'=>9,
    'problems'=>['missing','projection','origin','private message','origin']],1000);
ensure($sample['warning'] && $sample['reasons']===['missing','projection','origin','unknown']);
echo "PASS archive source, time, price, identity and public diagnostics\n";
