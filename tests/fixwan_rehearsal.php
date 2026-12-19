<?php
declare(strict_types=1);
// CLI only. Never publish a listener or use the Dogado data directory.
if (PHP_SAPI !== 'cli') exit(1);
require __DIR__.'/../api/fixwan_test_heartbeat.php';
use function Mosa2\FixwanTest\handle;
use const Mosa2\FixwanTest\RUN;

$dir = $argv[1];
umask(0077);
if (!mkdir($dir, 0700)) throw new RuntimeException('isolated test state');
$issued = time();
file_put_contents($dir.'/session.json', json_encode(['run'=>RUN, 'mode'=>'replay',
    'issued'=>$issued, 'expires'=>$issued+1800], JSON_THROW_ON_ERROR));
file_put_contents($dir.'/state.json', json_encode(['run'=>RUN, 'events'=>[], 'duplicates'=>0]));
touch($dir.'/state.lock');
echo json_encode([RUN,$issued])."\n";
while (($line = fgets(STDIN)) !== false) {
    [$now, $data] = json_decode($line,true,16,JSON_THROW_ON_ERROR);
    $res = handle($dir, 'POST', true, json_encode($data,JSON_THROW_ON_ERROR), $now ?? time());
    echo json_encode($res, JSON_THROW_ON_ERROR)."\n";
}
