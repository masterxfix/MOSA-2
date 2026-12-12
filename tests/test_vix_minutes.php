<?php
declare(strict_types=1);
require_once __DIR__.'/../scripts/market_collector/vix_daily.php';
use function Mosa2\VixCollector\{collectMinutes,minutePoints};
use function Mosa2\MarketVix\{snapshot,minutes};

function verify(bool $ok): void {
    if (!$ok) throw new RuntimeException('Unexpected VIX data at line '.debug_backtrace()[0]['line']);
}
$dir = sys_get_temp_dir().'/m2-session-'.bin2hex(random_bytes(6));
mkdir($dir, 0700);
try {
    $clock = strtotime('2026-12-12 15:00 UTC');
    $file = $dir.'/m2_vix_minutes.json';
    $daily = $dir.'/m2_vix_daily.csv';
    file_put_contents($daily, "DATE,OPEN,HIGH,LOW,CLOSE\n12/11/2026,25,27,21,24\n12/10/2026,24,28,21,26\n");
    verify(snapshot($daily,true)['range']===['low'=>21.0,'high'=>27.0]);
    $guid = '00000000-0000-0000-0000-000000000000';
    $calls = [];
    $rows = [['Time'=>'16:00:00','Last'=>24],['Time'=>'09:30:00','Last'=>25],
        ['Time'=>'08:00:00','Last'=>26],['Time'=>'10:00:00','Last'=>null]];
    $get = static function(string $path) use (&$calls,$guid,&$rows) {
        $calls[] = $path;
        return str_starts_with($path,'tokens/') ? ['Key'=>$guid] : $rows;
    };
    verify(collectMinutes($dir,'',$clock,$get)==='not_configured' && !$calls);
    verify(collectMinutes($dir,$guid,$clock,$get)==='stored');
    verify(str_starts_with($calls[1],'intraday/quotes/VIX/2026-12-11/60/'));
    verify(collectMinutes($dir,$guid,$clock,$get)==='not_due' && count($calls)===2);
    $read = minutes($file,$clock);
    verify($read['points']===[[strtotime('2026-12-11 14:30 UTC'),25],[strtotime('2026-12-11 21:00 UTC'),24]]);
    verify(minutes($file,$clock-1)===null);
    verify(minutePoints($rows,'2026-07-06',$clock)[0][0]===strtotime('2026-07-06 13:30 UTC'));
    verify(minutePoints($rows,'2026-12-12',$clock)===[]);
    $rows = [];
    verify(collectMinutes($dir,$guid,$clock+3601,$get)==='unavailable');
    verify(minutes($file,$clock+3601)===$read);
    $rows = [['Time'=>'10:00:00','Last'=>22]];
    verify(collectMinutes($dir,$guid,$clock+7202,$get)==='stored');
    verify(count(minutes($file,$clock+7202)['points'])===3);
    file_put_contents($file,'{');
    verify(minutes($file,$clock)===null);
    verify(snapshot($daily,false)['value']===24.0);
    $monday = strtotime('2026-12-14 15:05 UTC');
    $rows = [];
    verify(collectMinutes($dir,$guid,$monday,$get)==='unavailable');
    verify(str_contains(end($calls),'/2026-12-14/'));
    $rows = [['Time'=>'09:31:00','Last'=>25]];
    verify(collectMinutes($dir,$guid,$monday+300,$get)==='stored');
    verify(minutes($file,$monday+300)['key']==='2026-12-11');
    verify(collectMinutes($dir,$guid,$monday+600,$get)==='stored');
    verify(minutes($file,$monday+600)['key']==='2026-12-14');
    echo "PASS VIX collection, session dates, throttling, gaps, publication and readback\n";
} finally {
    foreach (glob($dir.'/*') as $path) unlink($path);
    rmdir($dir);
}
