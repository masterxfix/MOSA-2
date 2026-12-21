<?php
declare(strict_types=1);
namespace Mosa2\DayVolume;
if (PHP_SAPI!=='cli') exit;
require_once __DIR__.'/test_volume_batch.php';

$folder=sys_get_temp_dir().'/m2-direction-'.bin2hex(random_bytes(6));
mkdir($folder,0700);
try {
    $db=fixtureDb(':memory:');
    fixtures($db,$folder,1);
    $method=method_exists($db,'createFunction')?'createFunction':'sqliteCreateFunction';
    $db->$method('UTC_TIMESTAMP',static fn($precision)=>'2026-12-11 11:15:00',1);
    $db->exec("ALTER TABLE m2_asset_identifiers ADD COLUMN valid_from TEXT;
        CREATE TABLE m2_assets(entity_id INTEGER, status TEXT);
        CREATE TABLE m2_entities(id INTEGER,entity_type TEXT,status TEXT);
        INSERT INTO m2_assets VALUES(1,'active');
        INSERT INTO m2_entities VALUES(1,'asset','active')");
    $now=new \DateTimeImmutable('2026-12-11T11:15:00Z');
    $read=static fn()=>detail($db,$folder,$now,'DE0000000001');
    $base=$read();
    ensure(!isset($base['daily_volume']['directions']),'volume alone has no side');
    $files=[];
    foreach (['2026-12-11','2026-12-10'] as $date) foreach (['XETR','XFRA'] as $mic) {
        $path=profileFile($folder,'1',$mic,$date);
        $p=json_decode(file_get_contents($path),true);
        $p['flow']=['slots'=>[40=>['buy'=>60,'sell'=>30,'count'=>3,'ticks'=>70],
            48=>['buy'=>99,'sell'=>2],49=>['buy'=>1,'sell'=>0]],'audit'=>[]];
        file_put_contents($path,json_encode($p));
        $files[$date][$mic]=$path;
    }
    $with=$read();
    ensure($with['daily_volume']['directions']===['XETR'=>[40=>['buy'=>60,'sell'=>30]]],
        'no snapshot, historical, overfull or extra intervals');
    unset($with['daily_volume']['directions']);
    ensure($with===$base,'day totals and comparison unchanged');
    $path=$files['2026-12-11']['XETR'];
    $bad=json_decode(file_get_contents($path),true);
    $bad['version'][1]='2026-12-11 10:00:00';
    file_put_contents($path,json_encode($bad));
    ensure(!isset($read()['daily_volume']['directions']),'reject a stale profile');
    ensure(detailDirections([4=>100,5=>30],['slots'=>[4=>['buy'=>-5,'sell'=>20],5=>['buy'=>1.5,'sell'=>10]]])===[],
        'no negative or fractional amounts');
    echo "PASS current volume directions, verified profiles, unchanged comparison and neutral fallbacks\n";
} finally { clearFixture($folder); }
