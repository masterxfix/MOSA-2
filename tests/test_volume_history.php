<?php
declare(strict_types=1);
namespace Mosa2\DayVolume;
require_once __DIR__.'/test_volume_batch.php';
require_once __DIR__.'/../scripts/volume_history.php';

$folder=sys_get_temp_dir().'/m2-history-'.bin2hex(random_bytes(10));
mkdir($folder,0700);
try {
    $db=fixtureDb(':memory:');
    fixtures($db,$folder,1,true);
    $r=$db->query("SELECT *, 'DE0000000001' AS isin,'deutsche_boerse_delayed' AS provider
        FROM m2_market_session_volumes WHERE venue='XETR' AND session_date='2026-12-11'")->fetch();
    $fileId=$db->query("SELECT file_id FROM m2_provider_fetches WHERE parser_key LIKE '%-posttrade-%' ORDER BY observed_at DESC LIMIT 1")->fetchColumn();
    $add=$db->prepare("INSERT INTO m2_provider_fetches VALUES(1,1,?,200,'2026-12-11 11:13:00',?)");
    for ($i=0;$i<512;$i++) $add->execute(['mifir_DETR-posttrade-'.$i,$fileId]);
    ensure(intervals($db,$folder,'1',$r['isin'],$r,true)===null,'web limit remains');
    $bins=historicalBins($db,$folder,$r);
    ensure(is_array($bins) && array_sum($bins)===1300 && $bins[48]===100,'offline deduplication');
    $r['pieces']++;
    ensure(historicalBins($db,$folder,$r)===null,'reject total mismatch');
    echo "PASS volume history: 513 inputs, duplicates and total mismatch\n";
} finally { clearFixture($folder); }
