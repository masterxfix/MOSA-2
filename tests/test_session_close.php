<?php
declare(strict_types=1);
namespace Mosa2\SessionClose;
use DateTimeImmutable;
use DateTimeZone;
require_once __DIR__.'/../scripts/market_collector/session_close.php';
function expect(bool $ok,string $case):void { if (!$ok) throw new \RuntimeException($case); }
$tz=new DateTimeZone('Europe/Berlin');
$now=new DateTimeImmutable('2026-12-15 18:52',$tz);
require_once __DIR__.'/../scripts/market_collector/hong_kong_volume.php';
foreach (['2026-12-14 09:59 UTC'=>'2026-12-11','2026-12-14 10:00 UTC'=>'2026-12-14',
          '2026-12-13 12:00 UTC'=>'2026-12-11','2026-06-15 12:00 Europe/Berlin'=>'2026-06-15'] as $time=>$expected) {
    expect(\Mosa2\HongKongVolume\dueDate(new DateTimeImmutable($time))===$expected,'HK '.$time);
}
foreach (\Mosa2\DayVolume\EXECUTION_FORMATS as $provider=>$format)
    foreach ($format['venues'] as $channel=>$aliases) foreach ($aliases as $alias)
        expect(feedFor($provider,$alias)===$channel,'feed '.$alias);
expect(!eligible('XXXX',$now->setTime(23,0)),'unknown venue');
$isin='DE0000000001';
$mic='XOSL';
$feed='OSL-EQUITIES';
$folder=sys_get_temp_dir().'/m2-session-'.bin2hex(random_bytes(6));
mkdir($folder,0700);
try {
    $trade=['MifidInstrumentID'=>$isin,'Venue'=>$mic,'MifidQuantity'=>'150.0',
        'TradeUniqueIdentifier'=>'A','TradingDateTime'=>'2026-12-15T15:22:00Z','MmtModificationIndicator'=>'-'];
    $body=json_encode($trade)."\n";
    $ledger=['A'=>[150,'2026-12-15T15:22:00.000000+00:00',65]];
    expect(replay($body.$body,$isin,$mic,$feed,$now)===fingerprint($ledger),'stable IDs');
    expect(replay($body.json_encode(['MmtModificationIndicator'=>'CANC']+$trade),$isin,$mic,$feed,$now)!==fingerprint($ledger),'late cancellation');
    expect(replay($body,$isin,'XPAR',$feed,$now)===null,'venue');
    $v=['session_date'=>'2026-12-15','source'=>'euronext_delayed','mic'=>$mic,'pieces'=>150,
        'market_at'=>'2026-12-15T15:22:00Z','observed_at'=>'2026-12-15T15:46:00Z','kind'=>'archived_trades_sum'];
    expect(!confirmed($folder,$now,'1',$isin,$v,$ledger),'clock alone');
    $gz=gzencode($body);$sha=hash('sha256',$gz);
    $dir=$folder.'/'.substr($sha,0,2);
    mkdir($dir,0700);
    file_put_contents($dir.'/'.$sha.'.ndjson.gz',$gz);
    $proof=['status'=>'ok','through'=>$now->getTimestamp()-1000,'sha'=>str_repeat('a',64),'assets'=>[$isin=>['sha'=>$sha]]];
    remember($folder,$feed,$proof,$now);
    expect(confirmed($folder,$now,'1',$isin,$v,$ledger),'full session');
    expect(!confirmed($folder,$now,'1',$isin,$v,['B'=>$ledger['A']]),'same quantity different ID');
    expect(!confirmed($folder,$now->modify('+1 day'),'1',$isin,$v,$ledger),'wrong date');
    $late=$now->setTime(22,45);
    $snap=['mic'=>'XFRA','source'=>'boerse_frankfurt_api','kind'=>'cumulative_session_snapshot','observed_at'=>'2026-12-15T21:32:00Z']+$v;
    expect(!confirmed($folder,$late,'1',$isin,$snap,[]),'first report');
    expect(!confirmed($folder,$late,'1',$isin,$snap,[]),'duplicate report');
    $snap['observed_at']='2026-12-15T21:36:00Z';
    expect(confirmed($folder,$late,'1',$isin,$snap,[]),'two post-session reports');
    $snap['pieces']++;
    expect(!confirmed($folder,$late,'1',$isin,$snap,[]),'revoke corrected close');
    foreach (['2026-12-15','2026-07-02'] as $date) {
        $end=new DateTimeImmutable($date.' 22:45',$tz);
        $series=$broken=[];
        for ($time=$end->setTime(7,30);$time<=$end->setTime(22,0);$time=$time->modify('+1 minute')) {
            $file=['name'=>'DETR-posttrade-'.gmdate('Y-m-d\TH_i',$time->getTimestamp()).'.json.gz','sha'=>str_repeat('a',64)];
            $series=advance($series,'DETR-posttrade',$file,[$isin=>['id'=>'1']]);
            if ($time->format('H:i')!=='12:00') $broken=advance($broken,'DETR-posttrade',$file,[$isin=>['id'=>'1']]);
        }
        expect(covered($series,$isin.'-1',$end),'continuous posttrade');
        expect(!covered($broken,$isin.'-1',$end),'minute gap');
        expect(!covered($series,$isin.'-2',$end),'late registration');
        expect(!eligible('XETA',$end->setTime(17,45)),'retail hours');
    }
    echo "PASS settlement replay, correction, time zones, missing minutes and snapshots\n";
} finally {
    foreach(glob($folder.'/*') as $f) {
        if(is_dir($f)){ foreach(glob($f.'/*') as $child)unlink($child);rmdir($f); }
        else unlink($f);
    }
    rmdir($folder);
}
