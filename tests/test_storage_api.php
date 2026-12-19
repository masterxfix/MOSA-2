<?php
declare(strict_types=1);
namespace Mosa2\Health;
require_once __DIR__.'/../api/health.php';
require_once __DIR__.'/../api/health_storage.php';
require_once __DIR__.'/../scripts/m027/storage.php';

$tables=[];
foreach(['market_observations','collector_requests','provider_fetches','files','market_trades','events'] as $i=>$name)
    $tables[]=['TABLE_NAME'=>'m2_'.$name,'DATA_LENGTH'=>5000000*$i+500000,'INDEX_LENGTH'=>2000000*$i];
$meta=\Mosa2\Storage\inventory($tables);
function example(int $ts,array $meta,int $i):array {
    return ['at'=>$ts,'day'=>berlin($ts)->format('Y-m-d'),'archive'=>312000000+$i*125000,
        'files'=>435000+$i,'trade'=>(int)berlin($ts)->format('N')<=5,
        'release'=>'DO_NOT_EXPOSE','private'=>'DO_NOT_EXPOSE']+$meta;
}
$origin=new \DateTimeImmutable('2026-12-22 00:06:36',new \DateTimeZone('Europe/Berlin'));
$now=$origin->getTimestamp();
$log=[];
for($i=-41;$i<0;$i++){
    $ts=$origin->modify("$i days")->setTime(23,59,42)->getTimestamp();
    $item=example($ts,$meta,$i);
    $item['data']+=($i===-3?41:42+$i)*1024000;
    $log=\Mosa2\Storage\merge($log,$item);
}
$live=storageReport($log,$now);
check(count($live['days'])===31 && !$live['stale'] && $live['current']['closed'] && $live['top'][0]['name']==='m2_events');
check(storageReport($log,$now+4000)['stale']);
$sat=strtotime('2026-12-19 17:18:36 Europe/Berlin');
$ready=storageReport(\Mosa2\Storage\merge([],example($sat,$meta,0)),$sat);
check(!$ready['current']['closed'] && count($ready['days'])===1);
$fixture=json_encode(compact('live','ready'),JSON_THROW_ON_ERROR);
check(!str_contains($fixture,'DO_NOT_EXPOSE'));
$log['current']['top'][0]['table']='bad<script>';
try{storageReport($log,$now);throw new \LogicException('table validation absent');}catch(\RuntimeException){}
check(storage('/path-that-is-never-present')===null);
if(in_array('--fixture',$argv,true))echo $fixture;
else echo "PASS snapshot API, private data excluded, stale and damaged input, archive window and live/standby fixtures\n";
