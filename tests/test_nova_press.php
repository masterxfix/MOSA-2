<?php
declare(strict_types=1);
namespace Mosa2\NovaPress;
require __DIR__.'/../api/nova_press.php';
require __DIR__.'/../api/health.php';
require __DIR__.'/../scripts/availability/monitor.php';
require __DIR__.'/../scripts/availability/nova_sources.php';
require __DIR__.'/../scripts/availability/nova_run.php';

function check(bool $ok):void{if(!$ok)throw new \RuntimeException('Check failed at line '.debug_backtrace()[0]['line']);}
$s=['since'=>100,'log'=>[],'cases'=>[]];
$rows=['rhm'=>['events'=>[[80,'timeout',0,4560],[101,'timeout',0,4502],[131,'server',503,20],[161,'ok',200,107]]]];
ingest($s,$rows,165);
ingest($s,$rows,165);
check(count($s['cases'])===1 && empty($s['open']));
$ref=array_key_first($s['cases']);
$c=&$s['cases'][$ref];
check($c['back']===161 && $c['at']===101);
$obs=evidence(['rhm'=>['at'=>160,'kind'=>'ok']],null,'rhm',165);
check(str_contains($obs['peers'],'4 offen'));
foreach([0,5,15,60] as $n){
    $at=101+60*$n;
    check(due($s,$at-1)===[]);
    check(due($s,$at)===['rhm'=>[$ref=>[$n]]]);
    $result=['at'=>$at,'links'=>['/a','/b']];
    if($n===5)$result['links'][]='/new';
    if($n===15)$result=['reason'=>'Pause'];
    record($s,$c,$n,$at,$obs,$result);
    $claim=['action'=>'claim'];
    $j=dispatch($s,$claim,$at)[1]['job'];
    check(!$j['history'] && !$j['navigation'] && !str_contains($j['text'],'/new'));
    check(dispatch($s,$claim,$at)[1]['job']===null);
    $req=['action'=>'complete','id'=>$j['id'],'lease'=>$j['lease'],'ok'=>true,'reply'=>$n===15?'M2_READ ai':'Kurzbericht'];
    check(dispatch($s,['lease'=>'invalid']+$req,$at)[0]===404);
    check(dispatch($s,$req,$at)[0]===200);
    $count=count($s['log']);
    check(dispatch($s,$req,$at)[0]===200 && count($s['log'])===$count);
}
check($c['steps'][5]['links']===['/new'] && $c['steps'][15]['state']==='error');
check(str_contains($c['steps'][15]['finding'],'Nicht prüfbar'));
check(due($s,4000)===[]);
$rows['rhm']['events'][]=[4001,'blocked',403,1];
ingest($s,$rows,4001);
check(count($s['cases'])===2);
check(source('rhm',4010,4002)['until']===4010);
check(extractLinks('ionq','<a href="https://invalid.example/news/fake-example">x</a><a href="/news/real-example">y</a>')===['https://www.ionq.com/news/real-example']);
check(count(extractLinks('rhm','<a href="/de/media/news-watch/news/2026/12/2026-12-22-news"></a>'))===1);
check(count(extractLinks('drone','<a href="/media/press-releases/category/2026">2026</a>'))===0);
$dir=sys_get_temp_dir().'/m2-press-'.bin2hex(random_bytes(6));
mkdir($dir,0700);
update($dir,static function(&$v)use($s){$v=$s;});
check(state($dir)===$s);
// Exercise the real file reader and tick with a missed window, no network or live state.
mkdir($dir.'/availability');
mkdir($dir.'/availability/data');
$now=time();
update($dir,static function(&$v)use($now){
    $v=['since'=>$now-4000,'tick'=>0,'log'=>[],'cases'=>[]];
});
$path=$dir.'/availability/data/rhm.json';
file_put_contents($path,json_encode(['at'=>$now,'kind'=>'ok','next'=>$now+300,
    'events'=>[[$now-3610,'timeout',0,4502],[$now-3580,'ok',200,107]]]));
tick($dir,$dir);
tick($dir,$dir);
$saved=state($dir);
check(count($saved['cases'])===1 && $saved['pending']);
$first=array_values($saved['cases'])[0];
check($first['steps'][60]['state']==='queued' && $first['steps'][15]['state']==='missed');
check($first['back']===$now-3580 && str_contains($first['steps'][60]['finding'],'Abrufpause'));
unlink($path);
rmdir($dir.'/availability/data');
rmdir($dir.'/availability');
unlink($dir.'/journal.json');
unlink($dir.'/journal.lock');
rmdir($dir);
echo "NOVA · 0/5/15/60, recovery, idempotency, isolation, source limits and journal OK\n";
