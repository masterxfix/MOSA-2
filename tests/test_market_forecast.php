<?php
declare(strict_types=1);
require_once __DIR__.'/../api/market_forecast.php';
use function Mosa2\MarketForecast\{enabled,read,project,berlin,experiment};
const PNE='DE000A0JBPG2';
const NVDA='US67066G1040';

function checkFan(bool $ok,string $label):void{
    if(!$ok)throw new RuntimeException($label);
}
function when(string $time):int{
    return (new DateTimeImmutable($time,new DateTimeZone('Europe/Berlin')))->getTimestamp();
}
$server=['REMOTE_USER'=>'test','HTTP_HOST'=>'mosa2-test.scharwerk.de','SERVER_NAME'=>'mosa2-test.scharwerk.de',
    'HTTPS'=>'on','HTTP_X_M2_FORECAST'=>'week'];
checkFan(enabled(PNE,$server)&&enabled(NVDA,$server)&&!enabled('DE0005936124',$server),'ISIN scope');
foreach(array_keys($server) as $key){
    $without=$server;unset($without[$key]);
    checkFan(!enabled(PNE,$without),'Requires '.$key);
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
$f=project(PNE,$days,$now);
checkFan($f['status']==='fixed'&&$f['start']===$stamp&&$f['issued']===$stamp+30,'Market and capture timestamps');
checkFan(abs($f['sigma']-.023066224595375)<1e-10,'Nine log changes without weekend');
checkFan(array_column($f['targets'],'time')===[$stamp+86400,$stamp+172800],'No Christmas Eve or holiday');
foreach($f['targets'] as $i=>$target){
    foreach([-2,-1,1,2] as $k=>$factor)
        checkFan(abs($target['bands'][$k]-4.51*exp($factor*.023066224595375*sqrt($i+1)))<1e-8,'Frozen band');
}
$partial=$days;unset($partial['2026-12-10']);
checkFan(project(PNE,$partial,$now)['status']==='history','No gap bridging');
$partial=$days;array_pop($partial['2026-12-15']);
checkFan(project(PNE,$partial,$now)['status']==='history','No partial day');
checkFan(project(PNE,$days,berlin($stamp+1801))['status']==='quote','Stale quote');
checkFan(project(PNE,$days,berlin($stamp-1))['status']==='quote','Future quote');
checkFan(project(PNE,$days,berlin($stamp+3*86400))['status']==='closed','No holiday start');
checkFan(project(PNE,$days,berlin(when('2028-01-03 12:00')))['status']==='calendar','Unverified calendar');

$dir=sys_get_temp_dir().'/m2-forecast-test-'.bin2hex(random_bytes(6));
try{
    $first=read($days,$stamp+30,$dir,PNE);
    checkFan($first===$f,'First capture');
    $file=$dir.'/'.PNE.'-2026-12-21.json';
    $raw=file_get_contents($file);
    checkFan((fileperms($file)&0077)===0,'Private mode');
    $days['2026-12-21'][]=[$stamp+1000,4.08];
    $days['2026-12-18'][1][1]=500;
    checkFan(read($days,$stamp+1001,$dir,PNE)===$f,'Do not refit after new quotes or corrections');
    $t=$stamp+86400;
    $days['2026-12-22']=[[$t-905,4.42],[$t-20,4.55],[$t+1,4.99]];
    $days['2026-12-23']=[[$t+86400-901,4.6],[$t+86400+1,4.01]];
    checkFan(read($days,$t-1,$dir,PNE)===$f,'Do not compare early');
    $next=read($days,$t,$dir,PNE);
    checkFan($next['targets'][0]['actual']===[$t-20,4.55]&&!array_key_exists('actual',$next['targets'][1]),'Prior quote only');
    $done=read($days,$stamp+4*86400,$dir,PNE);
    checkFan(array_key_exists('actual',$done['targets'][1])&&$done['targets'][1]['actual']===null,'No suitable observation');
    checkFan(file_get_contents($file)===$raw&&count(glob($dir.'/*'))===1,'Never overwrite or persist actuals');
    file_put_contents($file,'{');
    checkFan(read($days,$stamp+2000,$dir,PNE)['status']==='unavailable'&&file_get_contents($file)==='{','Do not replace corruption');
}finally{
    foreach(glob($dir.'/*') as $file)unlink($file);
    if(is_dir($dir))rmdir($dir);
}
echo "PASS forecast: scope, calendar, RMS bands, immutable capture, no leakage, missing data\n";

$nv=[];
foreach([9=>123.06,10=>116.74,11=>118.82,14=>115.78,15=>110.81,16=>115.84,17=>126.53,18=>132.04] as $n=>$price){
    $day=sprintf('2026-12-%02d',$n);
    $nv[$day]=[[when($day.' 22:55'),$price]];
}
$nv['2026-12-21']=[[$stamp-10,131],[$stamp,133]];
$unready=project(NVDA,$nv,$now);
checkFan($unready===['status'=>'history','isin'=>NVDA,'available'=>8,
    'missing'=>['2026-12-07','2026-12-08'],'earliest'=>'2026-12-28'],'Eight closes, earliest after holidays');
$dir=sys_get_temp_dir().'/m2-pair-test-'.bin2hex(random_bytes(6));
try{
    $days['2026-12-18'][1][1]=4.5;
    $days['2026-12-21']=[[$stamp-19,4.52],[$stamp,4.51]];
    $pneFile=$dir.'/'.PNE.'-2026-12-21.json';
    $start=experiment(NVDA,[PNE=>$days,NVDA=>$nv],$stamp+30,$dir);
    $stats=$start['stats'];unset($start['stats']);
    checkFan($start===$unready&&is_file($pneFile)&&count(glob($dir.'/*'))===1,'Freeze only the eligible instrument');
    checkFan($stats['rows'][PNE]['pending']===2&&$stats['rows'][NVDA]['n']===0&&
        $stats['paired'][PNE]['width']===null&&$stats['next']===$stamp+86400,'No fabricated scores');
    $raw=file_get_contents($pneFile);
    foreach([21,22,23] as $n){
        $date='2026-12-'.$n;
        $days[$date][]=[when($date.' 22:00'),4.50+($n-20)*.01];
        $nv[$date][]=[when($date.' 22:00'),133.0+($n-20)*.5];
    }
    checkFan(project(NVDA,$nv,berlin($stamp+86400+30))['available']===8,'No current-week training');
    $nextWeek=when('2026-12-28 12:00');
    $days['2026-12-28']=[[$nextWeek-120,4.55],[$nextWeek-5,4.56]];
    $nv['2026-12-28']=[[$nextWeek-120,135.10],[$nextWeek,135.20]];
    $gap=$nv;unset($gap['2026-12-22']);
    $late=project(NVDA,$gap,berlin($nextWeek+10));
    checkFan($late['available']===9&&$late['missing']===['2026-12-22']&&$late['earliest']>'2026-12-28','No backfilling an absent close');
    $pair=[PNE=>$days,NVDA=>$nv];
    $p=experiment(PNE,$pair,$nextWeek+10,$dir);
    $n=experiment(NVDA,$pair,$nextWeek+20,$dir);
    checkFan($n['status']==='fixed'&&$n['isin']===NVDA&&abs($n['price']-135.2)<1e-8&&
        $n['issued']===$p['issued']&&$p['price']===4.56&&$p['isin']===PNE,'Independent, simultaneous captures');
    checkFan(count(glob($dir.'/*'))===3&&file_get_contents($pneFile)===$raw,'Original PNE file is untouched');
    checkFan(array_column($n['targets'],'time')===[$nextWeek+86400,$nextWeek+172800],'No Dec 31 or Jan 1');
    checkFan($n['stats']['rows'][PNE]['n']===1&&$n['stats']['rows'][PNE]['missing']===1&&
        $n['stats']['paired'][NVDA]['n']===0,'Prior individual run does not enter paired results');
    $t=$nextWeek+86400;
    $pair[PNE]['2026-12-29']=[[$t-30,4.56]];
    $pair[NVDA]['2026-12-29']=[[$t-20,160],[$t+15,135.2]];
    $done=experiment(NVDA,$pair,$t+60,$dir);
    $coupled=$done['stats']['paired'];
    checkFan($coupled[NVDA]['n']===1&&$coupled[PNE]['inner']===1&&$coupled[NVDA]['outside']===1,'Comparable pair scored once');
    checkFan(abs($coupled[NVDA]['error']-(160-135.2)/135.2)<1e-8&&$coupled[PNE]['error']===0.0&&
        abs($coupled[NVDA]['width']-($n['targets'][0]['bands'][3]-$n['targets'][0]['bands'][0])/135.2)<1e-8,'Relative absolute error and full width');
    $pair[PNE]['2026-12-29']=[[$t-905,4.56]];
    $pair[NVDA]['2026-12-29']=[[$t,135]];
    $apart=experiment(NVDA,$pair,$t+60,$dir);
    checkFan($apart['stats']['paired'][PNE]['n']===0&&$apart['stats']['rows'][NVDA]['inner']===1,'Quotes too far apart to pair');
    $noPne=$dir.'/'.PNE.'-2026-12-28.json';
    file_put_contents($noPne,file_get_contents($dir.'/'.NVDA.'-2026-12-28.json'));
    $broken=experiment(PNE,$pair,$t+60,$dir);
    checkFan($broken['status']==='unavailable'&&$broken['stats']['partial']===true,'Reject wrong ISIN even in valid file');
    checkFan(experiment('DE0005936124',$pair,$t+60,$dir)===['status'=>'unavailable'],'Cannot request another candidate');
}finally{
    foreach(glob($dir.'/*') as $file)unlink($file);
    if(is_dir($dir))rmdir($dir);
}
echo "PASS paired forecasts: PNE preserved, Nvidia waits for 10 closes, no mixed prices or false matches\n";
