<?php
declare(strict_types=1);
namespace Mosa2\Tickets;
require __DIR__.'/../api/tickets.php';
require __DIR__.'/../api/ticket_nova.php';
function verify(bool $ok):void {
    if(!$ok)throw new \RuntimeException('Ticket check failed at '.debug_backtrace()[0]['line']);
}
$base=['REMOTE_USER'=>'test','REQUEST_METHOD'=>'POST','HTTP_HOST'=>\Mosa2\NovaChat\HOST,
    'SERVER_NAME'=>\Mosa2\NovaChat\HOST,'HTTPS'=>'on','HTTP_X_M2_TICKETS'=>'1',
    'HTTP_ORIGIN'=>\Mosa2\NovaChat\ORIGIN,'CONTENT_TYPE'=>'application/json'];
verify(allowed($base));
foreach(['HTTP_ORIGIN'=>'https://invalid','REMOTE_USER'=>'mosa2-nova-worker','HTTP_SEC_FETCH_SITE'=>'cross-site',
    'HTTP_X_M2_TICKETS'=>'','CONTENT_TYPE'=>'text/plain'] as $k=>$v)
    verify(!allowed([$k=>$v]+$base));
verify(!allowed(['REMOTE_USER'=>'mosa2-codex-worker']+$base));
$dir=sys_get_temp_dir().'/m2-ticket-'.bin2hex(random_bytes(6));
$db=database($dir);
$stream=str_repeat('a',32);
$sample=['at'=>1000,'ms'=>145,'http'=>503,'last'=>970,'kind'=>'read','stream'=>$stream];
$send=static fn($s)=>atomic($db,static fn($db)=>market($db,['samples'=>[$s]],2000));
$send($sample);$send($sample);
verify(count(dashboard($db,false)['singles'])===1 && array_sum(counts($db))===0);
$send(['at'=>1030]+$sample);
$send(['at'=>1060]+$sample);
verify(counts($db)['Offen']===1 && detail($db,1)['job']==='queued');
$claim=['action'=>'claim'];
$job=dispatch($db,$claim,1061)[1]['job'];
verify(!$job['navigation'] && !$job['history'] && str_contains($job['text'],'HTTP 503'));
verify(dispatch($db,$claim,1062)===null);
$done=['action'=>'complete','lease'=>$job['lease'],'id'=>$job['id'],'ok'=>true,'reply'=>'Ursache offen.'];
verify(dispatch($db,['lease'=>'bad']+$done,1063)===null);
$send(['at'=>1090,'kind'=>'ok','last'=>1090,'http'=>200]+$sample);
verify(counts($db)['Beobachtung']===1);
dispatch($db,$done,1091);dispatch($db,$done,1092);
verify(counts($db)['Beobachtung']===1 && count(array_filter(detail($db,1)['events'],fn($e)=>$e['kind']==='report'))===1);
$send(['at'=>1120]+$sample);
verify(counts($db)['Offen']===1);
foreach([1150,1180,1480] as $at)observe($db,'market',$at,false,'OK',$stream);
verify(counts($db)['Beobachtung']===1);
for($at=1510;$at<1780;$at+=30)observe($db,'market',$at,false,'OK',$stream);
verify(counts($db)['Beobachtung']===1);
observe($db,'market',1780,false,'OK',$stream);
verify(counts($db)['Geschlossen']===1);
$job=dispatch($db,$claim,1781)[1]['job'];
verify(str_contains($job['text'],'Abschlussbericht'));
dispatch($db,['id'=>$job['id'],'lease'=>$job['lease'],'reply'=>'M2_READ ai']+$done,1782);
verify(detail($db,1)['job']==='error');
observe($db,'market',1810,true,'Fehler',$stream);
observe($db,'market',1840,true,'Fehler',$stream);
verify(detail($db,2)['related'][0]['id']===1);
$create=['action'=>'create','key'=>str_repeat('a',32),'title'=>'Notiz','area'=>'WAN',
    'priority'=>'Hoch','owner'=>'Frank','body'=>'Manuell'];
$id=edit($db,$create,1850);
verify(edit($db,$create,1851)===$id && detail($db,$id)['job']===null);
$edit=['action'=>'update','id'=>$id,'revision'=>1,'state'=>'Geschlossen','note'=>'Nur intern','priority'=>'Hoch','owner'=>'Frank'];
edit($db,$edit,1860);
try{edit($db,$edit,1861);verify(false);}catch(\DomainException){}
verify(!str_contains(prompt($db,detail($db,$id),true,1861),'Nur intern'));
$sampleRow=['problems'=>['database'],'db_ms'=>21,'heartbeat'=>['age_s'=>231],
    'ticks'=>[['http'=>10,'http_failed'=>1]],'view'=>['count'=>12],'reader_ms'=>2501];
foreach([1900,1960] as $at)minute($db,['time'=>$at]+$sampleRow);
verify(counts($db)['Offen']===5 && counts($db)['Geschlossen']===2);
$job=dispatch($db,$claim,1961)[1]['job'];
dispatch($db,$claim,2062);
verify(detail($db,2)['job']==='error');
try{atomic($db,static function($db)use($sample){market($db,['samples'=>[['at'=>2090]+$sample,[]]],2091);});verify(false);}
catch(\InvalidArgumentException){}
verify(row($db,"SELECT at FROM signals WHERE source='market'")['at']===1840);
unset($db);
verify(count(detail(database($dir),1)['events'])>5);
$db=database($dir);
$midday=strtotime('2026-12-29 12:00:25 Europe/Berlin');
$normal=['problems'=>[],'heartbeat'=>['age_s'=>25],'ticks'=>[],'db'=>['count'=>8],'db_ms'=>9];
$probe=static function(int $i,?int $ms)use($db,$midday,$normal){
    $view=$ms===null?[]:['view'=>['count'=>8],'reader_ms'=>$ms];
    minute($db,['time'=>$midday+60*$i]+$normal+$view);
};
$state=static fn()=>row($db,"SELECT state FROM tickets WHERE source='reader' ORDER BY id DESC LIMIT 1")['state'];
$probe(0,440);
verify($state()==='Beobachtung');
foreach([1,2,4] as $i)$probe($i,null);
$probe(5,410);
verify($state()==='Beobachtung'); // missing minute
for($i=6;$i<15;$i++)$probe($i,null);
$probe(15,408);
verify($state()==='Beobachtung'); // mandatory full read missing at minute 10
for($i=16;$i<20;$i++)$probe($i,null);
$probe(20,442);
verify($state()==='Geschlossen');
$probe(25,2400);
for($i=26;$i<30;$i++)$probe($i,null);
$probe(30,2321);
verify($state()==='Offen');
unset($db);
unlink($dir.'/journal.sqlite');rmdir($dir);
echo "Tickets OK · access, duplicate delivery, retry, recurrence, recovery gap, history, private notes, isolated NOVA, timeout, rollback\n";
