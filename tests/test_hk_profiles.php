<?php
declare(strict_types=1);
require __DIR__.'/../api/market_archive_price.php';
use function Mosa2\ArchivePrice\volumeProfiles;
$now=new DateTimeImmutable("2026-12-21T02:00:00Z");
$p=['first'=>10,'bins'=>[10=>800,11=>150],'sum'=>950,'count'=>12,'closed'=>false,
    'last'=>strtotime('2026-12-21T01:46Z')];
$read=fn($profile)=>volumeProfiles(['profiles'=>['2026-12-21'=>$profile],'open_minutes'=>[570=>800]],$now);
$r=$read($p);
if(($r['days']['2026-12-21']['bins']??[])!==$p['bins']||isset($r['open_minutes']))throw new Exception('early view');
foreach([['sum'=>2],['last'=>$now->getTimestamp()+1],['first'=>14],['bins'=>[20=>950]],['bins'=>[15=>950]]] as $bad){
  if($read($bad+$p))throw new Exception('bad sample');
}
echo "RESULT HK profile validation at 03:00 OK\n";
