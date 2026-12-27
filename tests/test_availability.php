<?php
declare(strict_types=1);
namespace Mosa2\Availability;
require __DIR__.'/../scripts/availability/monitor.php';
require __DIR__.'/../api/health.php';
use function Mosa2\Health\snapshot;
function expect(bool $ok,string $label): void {
    if(!$ok)throw new \RuntimeException($label);
}
expect(retryDelay('Retry-After: 600',100)===600,'relative retry');
expect(retryDelay('retry-after: '.gmdate('D, d M Y H:i:s',700).' GMT',100)===600,'date retry');
expect(retryDelay('Server: test',100)===0,'ignore unrelated headers');
$base=sys_get_temp_dir().'/availability-'.bin2hex(random_bytes(6));
$dir=$base.'/availability/data';
mkdir($dir,0700,true);
$at=strtotime('2026-12-19 10:00:00 UTC');
function response(string $kind,int $code,int $retry=0): array {
    return compact('kind','code','retry')+['ms'=>105];
}
try{
    $read=fn(int $ts)=>snapshot($base,$ts,null)['nel'];
    expect($read($at)===null,'no state');
    $server=fn()=>response('server',503);
    $never=fn()=>throw new \RuntimeException('duplicate or paused request');
    tick($dir,$at,$server);
    tick($dir,$at+2,$never);
    expect($read($at)['count']===1,'first failure');
    tick($dir,$at+30,fn()=>response('timeout',0));
    $row=$read($at+30);
    expect($row['count']===2 && $row['since']===$at,'second failure');
    tick($dir,$at+120,$server);
    expect($read($at+120)['count']===1,'gap resets streak');
    tick($dir,$at+150,fn()=>response('ok',200));
    $row=$read($at+150);
    expect($row['count']===0 && $row['events'][3][1]==='ok','recovery');
    tick($dir,$at+180,fn()=>response('limited',429,600));
    tick($dir,$at+750,$never);
    tick($dir,$at+780,fn()=>response('blocked',403));
    tick($dir,$at+840,$never);
    expect($read($at+840)['count']===0,'blocked is not down');
    for($i=0;$i<125;$i++)tick($dir,$at+4500+30*$i,$server);
    expect(count($read($at+8400)['events'])===10,'bounded view');
    expect(array_keys(TARGETS)===\Mosa2\Health\PRESS_IDS,'same companies');
    foreach(['rhm','ionq','drone','max'] as $id)
        tick($dir,$at+8400,fn()=>response('ok',200),$id);
    tick($dir,$at+8430,$server,'ionq');
    tick($dir,$at+8430,fn()=>response('limited',429,600),'max');
    tick($dir,$at+8460,$never,'max');
    tick($dir,$at+8460,fn()=>response('ok',200),'ionq');
    $all=snapshot($base,$at+8460,null)['press'];
    expect(count($all)===5 && $all['nel']['count']>5 && $all['rhm']['events']===[] &&
        count($all['ionq']['events'])===2 && $all['max']['next']===$at+9030,'independent state');
    file_put_contents($dir.'/nel.json','{');
    expect(snapshot($base,$at+8460,null)['press']['ionq']['code']===200,'sibling still available');
    expect($read($at+8400)===null,'corrupt snapshot isolated');
    $events=['nel'=>['events'=>[[80,'timeout'],[90,'ok']]],'rhm'=>['events'=>[[120,'server']]]];
    $receipt=static fn($account,$write=null)=>\Mosa2\Health\pressReceipts($dir,$account,$events,$write);
    expect($receipt('userA')===[],'new account');
    $receipt('userA',['id'=>'nel','at'=>80]);
    $receipt('userA',['id'=>'rhm','at'=>120]);
    expect($receipt('userA')===['nel'=>80,'rhm'=>120] && $receipt('userB')===[],'shared account and isolated accounts');
    foreach([['id'=>'nel','at'=>90],['id'=>'nel','at'=>999],['id'=>'bad','at'=>80]] as $bad){
        try{$receipt('userA',$bad);throw new \RuntimeException('invalid event accepted');}
        catch(\InvalidArgumentException){}
    }
    echo "PASS availability, timing, rate limits, failure isolation and recovery\n";
}finally{
    foreach(glob($dir.'/*') as $path)unlink($path);
    rmdir($dir);rmdir(dirname($dir));rmdir($base);
}
