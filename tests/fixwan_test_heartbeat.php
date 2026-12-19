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
    putPrivate($dir.'/session.json',['run'=>RUN,'issued'=>$now,'expires'=>$now+1200,'mode'=>'normal']);
    putPrivate($dir.'/state.json',['run'=>RUN,'events'=>[],'duplicates'=>0]);
    $normal=fn($i)=>['run'=>RUN,'seq'=>$i,'kind'=>'normal','observed_utc'=>$now+5*$i,
        'lan'=>true,'outside_a'=>true,'outside_b'=>true];
    $post=fn($row,$at)=>handle($dir,'POST',true,json_encode($row),$at);
    expect(handle($dir,'GET',true,'',$now)[1]['mode'],'normal');
    expect(handle($dir,'POST',true,$first,$now)[0],400);
    foreach ([['lan'=>1],['outside_a'=>null],['received_utc'=>$now],['seq'=>0],['seq'=>7]] as $bad)
        expect($post($bad+$normal(1),$now+5)[0],400);
    expect($post($normal(2),$now+10)[0],409);
    for ($i=1;$i<=6;$i++) {
        $event=$post($normal($i),$now+5*$i+1);
        expect($event[0],201);
        $exact=$normal($i); unset($exact['run']);
        expect($event[1]['event'],$exact+['received_utc'=>$now+5*$i+1]);
    }
    expect($post(['lan'=>false]+$normal(2),$now+38)[0],409);
    $again=$post($normal(2),$now+40);
    expect($again[1]['status'],'duplicate');
    expect($again[1]['event']['received_utc'],$now+11);
    $saved=json_decode(file_get_contents($dir.'/state.json'),true);
    expect($saved['duplicates'],1); expect(count($saved['events']),6);
    expect($post($normal(1),$now+1201)[0],410);
    echo "PASS: normal six probes, receipts, strict data, duplicate count, expiry\n";
    echo "PASS: authentication, sequence, duplicate time, delayed sample, expiry, private modes\n";
} finally {
    foreach (glob($dir.'/*') as $path) unlink($path);
    rmdir($dir);
}
