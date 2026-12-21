<?php
declare(strict_types=1);
require_once __DIR__.'/../api/market_forecast.php';
use function Mosa2\MarketForecast\{enabled,read,project,berlin};
use const Mosa2\MarketForecast\PILOT;

function checkFan(bool $ok,string $label):void{
    if(!$ok)throw new RuntimeException($label);
}
function when(string $time):int{
    return (new DateTimeImmutable($time,new DateTimeZone('Europe/Berlin')))->getTimestamp();
}
$server=['REMOTE_USER'=>'test','HTTP_HOST'=>'mosa2-test.scharwerk.de','SERVER_NAME'=>'mosa2-test.scharwerk.de',
    'HTTPS'=>'on','HTTP_X_M2_FORECAST'=>'week'];
checkFan(enabled(PILOT,$server)&&!enabled('DE0005936124',$server),'ISIN scope');
foreach(array_keys($server) as $key){
    $without=$server;unset($without[$key]);
    checkFan(!enabled(PILOT,$without),'Requires '.$key);
}
$history=[7=>4.6175,8=>4.515,9=>4.67,10=>4.595,11=>4.5525,14=>4.5975,15=>4.5825,16=>4.7475,17=>4.615,18=>4.50];
$days=[];
foreach($history as $n=>$price){
    $day=sprintf('2026-12-%02d',$n);
    $days[$day]=[[when($day.' 09:00'),8],[when($day.' 22:00'),$price]];
}
$stamp=when('2026-12-21 12:05:12');
$days['2026-12-20']=[[when('2026-12-20 18:00'),1000]];
$days['2026-12-21']=[[$stamp-19,4.52],[$stamp,4.51]];
$now=berlin($stamp+30);
$f=project($days,$now);
checkFan($f['status']==='fixed'&&$f['start']===$stamp&&$f['issued']===$stamp+30,'Market and capture timestamps');
checkFan(abs($f['sigma']-.023066224595375)<1e-10,'Nine log changes without weekend');
checkFan(array_column($f['targets'],'time')===[$stamp+86400,$stamp+172800],'No Christmas Eve or holiday');
foreach($f['targets'] as $i=>$target){
    foreach([-2,-1,1,2] as $k=>$factor)
        checkFan(abs($target['bands'][$k]-4.51*exp($factor*.023066224595375*sqrt($i+1)))<1e-8,'Frozen band');
}
$partial=$days;unset($partial['2026-12-10']);
checkFan(project($partial,$now)['status']==='history','No gap bridging');
$partial=$days;array_pop($partial['2026-12-15']);
checkFan(project($partial,$now)['status']==='history','No partial day');
checkFan(project($days,berlin($stamp+1801))['status']==='quote','Stale quote');
checkFan(project($days,berlin($stamp-1))['status']==='quote','Future quote');
checkFan(project($days,berlin($stamp+3*86400))['status']==='closed','No holiday start');
checkFan(project($days,berlin(when('2028-01-03 12:00')))['status']==='calendar','Unverified calendar');

$dir=sys_get_temp_dir().'/m2-forecast-test-'.bin2hex(random_bytes(6));
try{
    $first=read($days,$stamp+30,$dir);
    checkFan($first===$f,'First capture');
    $file=$dir.'/'.PILOT.'-2026-12-21.json';
    $raw=file_get_contents($file);
    checkFan((fileperms($file)&0077)===0,'Private mode');
    $days['2026-12-21'][]=[$stamp+1000,4.08];
    $days['2026-12-18'][1][1]=500;
    checkFan(read($days,$stamp+1001,$dir)===$f,'Do not refit after new quotes or corrections');
    $t=$stamp+86400;
    $days['2026-12-22']=[[$t-905,4.42],[$t-20,4.55],[$t+1,4.99]];
    $days['2026-12-23']=[[$t+86400-901,4.6],[$t+86400+1,4.01]];
    checkFan(read($days,$t-1,$dir)===$f,'Do not compare early');
    $next=read($days,$t,$dir);
    checkFan($next['targets'][0]['actual']===[$t-20,4.55]&&!array_key_exists('actual',$next['targets'][1]),'Prior quote only');
    $done=read($days,$stamp+4*86400,$dir);
    checkFan(array_key_exists('actual',$done['targets'][1])&&$done['targets'][1]['actual']===null,'No suitable observation');
    checkFan(file_get_contents($file)===$raw&&count(glob($dir.'/*'))===1,'Never overwrite or persist actuals');
    file_put_contents($file,'{');
    checkFan(read($days,$stamp+2000,$dir)['status']==='unavailable'&&file_get_contents($file)==='{','Do not replace corruption');
}finally{
    foreach(glob($dir.'/*') as $file)unlink($file);
    if(is_dir($dir))rmdir($dir);
}
echo "PASS forecast: scope, calendar, RMS bands, immutable capture, no leakage, missing data\n";
