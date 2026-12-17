<?php
declare(strict_types=1);
require __DIR__.'/../api/fixwan_test_heartbeat.php';
use function Mosa2\FixwanTest\handle;
use const Mosa2\FixwanTest\RUN;
function expect($actual,$expected): void {
    if ($actual!==$expected) throw new RuntimeException(json_encode(['actual'=>$actual,'expected'=>$expected]));
}
$dir=sys_get_temp_dir().'/m2-fixwan-test-'.bin2hex(random_bytes(6));
mkdir($dir,0700); $now=1800000000;
function putPrivate($path,$value): void {
    file_put_contents($path,json_encode($value)); chmod($path,0600);
}
try {
    putPrivate($dir.'/session.json',['run'=>RUN,'issued'=>$now,'expires'=>$now+3600]);
    putPrivate($dir.'/state.json',['run'=>RUN,'events'=>[]]);
    touch($dir.'/state.lock'); chmod($dir.'/state.lock',0600);
    $sample=fn($seq,$kind,$time)=>json_encode(['run'=>RUN,'seq'=>$seq,'kind'=>$kind,'observed_utc'=>$time]);
    $first=$sample(1,'online',$now);
    expect(handle($dir,'POST',false,$first,$now)[0],403);
    expect(handle($dir,'GET',false,'',$now)[0],403);
    expect(handle($dir,'PUT',true,'',$now)[0],405);
    expect(handle($dir,'POST',true,str_repeat('x',513),$now)[0],413);
    expect(handle($dir,'POST',true,'{',$now)[0],400);
    expect(handle($dir,'POST',true,$sample(2,'simulated_gap',$now),$now)[0],409);
    expect(handle($dir,'POST',true,$sample(1,'online',$now+60),$now)[0],409);
    expect(handle($dir,'GET',true,'',$now)[1]['count'],0);
    $a=handle($dir,'POST',true,$first,$now);expect($a[0],201);
    $b=handle($dir,'POST',true,$first,$now+5);expect($b[1]['status'],'duplicate');
    expect($b[1]['event'],$a[1]['event']);
    expect(handle($dir,'POST',true,$sample(1,'online',$now+1),$now+5)[0],409);
    expect(handle($dir,'GET',true,'',$now+5)[1]['last']['received_utc'],$now);
    $backlog=handle($dir,'POST',true,$sample(2,'simulated_gap',$now+5),$now+28);
    expect($backlog[0],201);expect($backlog[1]['event']['observed_utc'],$now+5);
    expect($backlog[1]['event']['received_utc'],$now+28);
    expect(handle($dir,'POST',true,$sample(3,'recovered',$now+28),$now+28)[0],201);
    expect(handle($dir,'GET',true,'',$now+29)[1]['count'],3);
    expect(handle($dir,'GET',true,'',$now+3601)[0],410);
    chmod($dir.'/state.json',0644);
    expect(handle($dir,'GET',true,'',$now+29)[0],503);
    echo "PASS: authentication, sequence, duplicate time, delayed sample, expiry, private modes\n";
} finally {
    foreach (glob($dir.'/*') as $path) unlink($path);
    rmdir($dir);
}
